import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AppApi } from '@openadlc/github';
import { AppGate } from './app-gate.js';
import { appAskerById, FOLLOW_INTERVAL_MS, followRepoMoves, readRepositoryById, readRepositoryByName, RepoMoves, type Asker, type MovableRepo } from './repo-move.js';

const ACME_API: MovableRepo = { id: 'repo-7', fullName: 'acme/api', githubId: '42' };

/** A client that answers each path from `answers`; a missing path is GitHub's 404. */
function asker(answers: Record<string, unknown>, asked: string[] = []): Asker {
  return async () => ({
    request: async <T,>(_method: string, path: string): Promise<T> => {
      asked.push(path);
      if (!(path in answers)) throw new Error(`GitHub 404 on ${path}`);
      const answer = answers[path];
      if (answer instanceof Error) throw answer;
      return answer as T;
    },
  });
}

describe('reading a repository from GitHub', () => {
  it('asks by the id, not the stored name, and gives the id as a string', async () => {
    const asked: string[] = [];
    expect(await readRepositoryById('42', [asker({ '/repositories/42': { id: 42, full_name: 'janedoe/api' } }, asked)])).toEqual({ id: '42', fullName: 'janedoe/api' });
    expect(asked).toEqual(['/repositories/42']);
  });

  it('asks the next client when one cannot answer, and is null when none does', async () => {
    const nobody: Asker = async () => null;
    const failing = asker({ '/repositories/42': new Error('GitHub 500') });
    const answering = asker({ '/repositories/42': { id: 42, full_name: 'janedoe/api' } });
    expect(await readRepositoryById('42', [nobody, failing, answering])).toEqual({ id: '42', fullName: 'janedoe/api' });
    expect(await readRepositoryById('42', [nobody, failing, asker({})])).toBeNull();
  });

  it('takes no answer about another id, or one without a name', async () => {
    expect(await readRepositoryById('42', [asker({ '/repositories/42': { id: 43, full_name: 'janedoe/api' } })])).toBeNull();
    expect(await readRepositoryById('42', [asker({ '/repositories/42': { id: 42 } })])).toBeNull();
  });

  it('reads the id and the current name by a stored name GitHub redirects', async () => {
    expect(await readRepositoryByName('acme/api', [asker({ '/repos/acme/api': { id: 42, full_name: 'janedoe/api' } })])).toEqual({ id: '42', fullName: 'janedoe/api' });
  });
});

function mover(answer: { id: string; fullName: string } | null | Error) {
  const move = vi.fn(async (input: { repoId: string; fullName: string }) => ({
    outcome: 'moved' as const,
    from: 'acme/api',
    repo: { id: input.repoId, fullName: input.fullName } as never,
  }));
  const readById = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const forgetReach = vi.fn();
  const lines: string[] = [];
  let now = 1_000_000;
  const moves = new RepoMoves({ readById, move, forgetReach, now: () => now, log: (line) => lines.push(line) });
  return { moves, move, readById, forgetReach, lines, later: (ms: number) => (now += ms) };
}

describe('following a move', () => {
  it('moves the row to the name GitHub answers for its id, and forgets what was learned of the app’s reach', async () => {
    const { moves, move, readById, forgetReach, lines } = mover({ id: '42', fullName: 'janedoe/api' });
    expect(await moves.follow(ACME_API, 'reconcile')).toEqual({ outcome: 'moved', from: 'acme/api', to: 'janedoe/api' });
    expect(readById).toHaveBeenCalledWith('42');
    expect(move).toHaveBeenCalledWith({ repoId: 'repo-7', fullName: 'janedoe/api', githubId: '42', source: 'reconcile' });
    expect(forgetReach).toHaveBeenCalledTimes(1);
    expect(lines).toEqual(['[bridge] acme/api moved on GitHub to janedoe/api; followed']);
  });

  it('changes nothing when GitHub answers the stored name, or does not answer', async () => {
    for (const answer of [{ id: '42', fullName: 'acme/api' }, null, new Error('GitHub 500')]) {
      const { moves, move, forgetReach } = mover(answer);
      const followed = await moves.follow(ACME_API, 'reconcile');
      expect(['unchanged', 'unanswered']).toContain(followed.outcome);
      expect(move).not.toHaveBeenCalled();
      expect(forgetReach).not.toHaveBeenCalled();
    }
  });

  it('asks nothing for a row with no id', async () => {
    const { moves, readById } = mover({ id: '42', fullName: 'janedoe/api' });
    expect(await moves.follow({ ...ACME_API, githubId: null }, 'webhook')).toEqual({ outcome: 'no-id' });
    expect(readById).not.toHaveBeenCalled();
  });

  it('asks GitHub about a row at most once a minute, and joins a lookup already going', async () => {
    const { moves, readById, later } = mover({ id: '42', fullName: 'acme/api' });
    const [first, second] = await Promise.all([moves.follow(ACME_API, 'webhook'), moves.follow(ACME_API, 'webhook')]);
    expect(first).toBe(second);
    expect(readById).toHaveBeenCalledTimes(1);
    expect(await moves.follow(ACME_API, 'webhook')).toEqual({ outcome: 'throttled' });
    later(FOLLOW_INTERVAL_MS);
    await moves.follow(ACME_API, 'reconcile');
    expect(readById).toHaveBeenCalledTimes(2);
  });

  it('logs a refused move with both names and changes nothing', async () => {
    const { moves, move, forgetReach, lines } = mover({ id: '42', fullName: 'janedoe/api' });
    move.mockRejectedValueOnce(new Error('OpenADLC already has a repository called api (someone/api)'));
    expect(await moves.follow(ACME_API, 'webhook')).toMatchObject({ outcome: 'refused', to: 'janedoe/api' });
    expect(forgetReach).not.toHaveBeenCalled();
    expect(lines).toEqual(['[bridge] acme/api moved on GitHub to janedoe/api, and was not followed: OpenADLC already has a repository called api (someone/api)']);
  });
});

describe('the reconcile’s step', () => {
  it('follows a repository GitHub moved with no delivery received, and says so', async () => {
    const { moves } = mover({ id: '42', fullName: 'janedoe/api' });
    const actions = await followRepoMoves({
      repositories: async () => [ACME_API],
      moves,
      readByName: async () => null,
      setGithubId: vi.fn(),
    });
    expect(actions).toEqual(['acme/api: moved on GitHub to janedoe/api; followed']);
  });

  it('fills in the id of a row that has none from its stored name, and says nothing when the name is GitHub’s', async () => {
    const setGithubId = vi.fn(async () => 'set' as const);
    const follow = vi.fn();
    const actions = await followRepoMoves({
      repositories: async () => [{ ...ACME_API, githubId: null }],
      moves: { follow },
      readByName: async () => ({ id: '42', fullName: 'Acme/API' }),
      setGithubId,
    });
    expect(setGithubId).toHaveBeenCalledWith('repo-7', '42');
    expect(follow).not.toHaveBeenCalled();
    expect(actions).toEqual([]);
  });

  it('stores the id and follows the move when GitHub redirected the stored name', async () => {
    const { moves, move } = mover({ id: '42', fullName: 'janedoe/api' });
    const setGithubId = vi.fn(async () => 'set' as const);
    const actions = await followRepoMoves({
      repositories: async () => [{ ...ACME_API, githubId: null }],
      moves,
      readByName: async () => ({ id: '42', fullName: 'janedoe/api' }),
      setGithubId,
    });
    expect(setGithubId).toHaveBeenCalledWith('repo-7', '42');
    expect(move).toHaveBeenCalledWith(expect.objectContaining({ repoId: 'repo-7', fullName: 'janedoe/api', githubId: '42' }));
    expect(actions).toEqual(['acme/api: moved on GitHub to janedoe/api; followed']);
  });

  it('reports an id another row holds and stores nothing', async () => {
    const follow = vi.fn();
    const actions = await followRepoMoves({
      repositories: async () => [{ ...ACME_API, githubId: null }],
      moves: { follow },
      readByName: async () => ({ id: '42', fullName: 'janedoe/api' }),
      setGithubId: vi.fn(async () => ({ conflict: { fullName: 'janedoe/api' } as never })),
    });
    expect(actions).toEqual(['acme/api is the same GitHub repository as janedoe/api; left without an id']);
    expect(follow).not.toHaveBeenCalled();
  });

  it('leaves a row GitHub does not answer for as it is', async () => {
    const setGithubId = vi.fn();
    expect(
      await followRepoMoves({ repositories: async () => [{ ...ACME_API, githubId: null }], moves: { follow: vi.fn() }, readByName: async () => null, setGithubId }),
    ).toEqual([]);
    expect(setGithubId).not.toHaveBeenCalled();
  });
});

describe('the app after a transfer', () => {
  const PRIVATE_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
  const credentials = async () => ({ clientId: 'Iv23client', privateKey: PRIVATE_KEY });

  /**
   * GitHub after `acme/api` (id 42) moved to janedoe: acme's installation (1)
   * no longer holds it, and the old name finds no installation.
   */
  function github() {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const api: AppApi = {
      async request<T>(method: string, path: string, token: string, body?: unknown): Promise<T> {
        calls.push({ method, path, body });
        if (path.startsWith('/app/installations?')) {
          return [
            { id: 1, account: { login: 'acme', id: 10, type: 'Organization' } },
            { id: 2, account: { login: 'janedoe', id: 20, type: 'User' } },
          ] as T;
        }
        if (path === '/repos/janedoe/api/installation') return { id: 2 } as T;
        if (path === '/repos/acme/api/installation') throw new Error('GitHub 404');
        const minted = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path);
        if (minted) {
          const ids = (body as { repository_ids?: number[] }).repository_ids;
          if (minted[1] === '1' && ids) throw new Error('GitHub 422');
          return { token: `ghs_installation_${minted[1]}` } as T;
        }
        if (path === '/repositories/42' && token === 'ghs_installation_2') return { id: 42, full_name: 'janedoe/api' } as T;
        throw new Error(`GitHub 404 on ${path}`);
      },
    };
    return { api, calls };
  }

  it('finds the repository by its id through the new owner’s installation', async () => {
    const { api } = github();
    const appGate = new AppGate({ credentials, api });
    // As main asks: the app by the stored name (which no longer resolves), then by the id.
    const found = await readRepositoryById('42', [() => appGate.client('acme/api'), appAskerById(api, credentials, '42')]);
    expect(found).toEqual({ id: '42', fullName: 'janedoe/api' });
  });

  it('gets the token for the new name through the new installation once the row follows', async () => {
    const { api, calls } = github();
    const appGate = new AppGate({ credentials, api });
    expect(await appGate.client('janedoe/api')).not.toBeNull();
    expect(calls.map((call) => call.path)).toEqual(['/repos/janedoe/api/installation', '/app/installations/2/access_tokens']);
  });
});
