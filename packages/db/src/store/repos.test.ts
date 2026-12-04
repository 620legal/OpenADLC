import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../client.js', () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  withTransaction: vi.fn(),
}));

import { query, queryOne, withTransaction } from '../client.js';
import {
  DEFAULT_MANIFEST_ASSET,
  RepoNameTaken,
  getRepoByGithubId,
  moveRepo,
  setGithubId,
  releasing,
  addRepo,
  getProductionChoice,
  getRepoByName,
  anyRelease,
  getHostCheck,
  getRelease,
  getTaskPostgres,
  listRepos,
  removeRepo,
  setDefaultBranch,
  setHostCheck,
  setProductionChoice,
  setRelease,
  setTaskPostgres,
  updateRepoSettings,
  upsertRepo,
} from './repos.js';

function row(extra: Record<string, unknown> = {}) {
  return {
    id: 'repo-1',
    name: 'openadlc-testbed',
    full_name: 'janedoe/openadlc-testbed',
    owner_bot_id: 'id-builder',
    concurrency: 1,
    stage_modes: { merged: 'assist' },
    spec_required_labels: [],
    human_review_paths: [],
    default_branch: 'main',
    color: 'blue',
    removed_at: null,
    github_id: null as string | null,
    ...extra,
  };
}

const INPUT = {
  name: 'api',
  fullName: 'acme/api',
  ownerBotId: 'id-builder',
  concurrency: 1,
  stageModes: { merged: 'untouched' as const },
  specRequiredLabels: [],
  humanReviewPaths: [],
  defaultBranch: 'main',
};

/** What a statement sets, without the columns it returns. */
function setClause(sql: string): string {
  return sql.slice(0, sql.indexOf(' returning '));
}

/** Every statement sent, whitespace folded. */
function sent(): { sql: string; params: unknown[] }[] {
  return [...vi.mocked(query).mock.calls, ...vi.mocked(queryOne).mock.calls].map(([sql, params]) => ({
    sql: String(sql).replace(/\s+/g, ' ').trim(),
    params: (params ?? []) as unknown[],
  }));
}

beforeEach(() => {
  vi.mocked(query).mockReset();
  vi.mocked(queryOne).mockReset();
  vi.mocked(withTransaction).mockReset();
});

describe('reading repositories', () => {
  it('finds only the ones OpenADLC works in, unless asked for the removed ones too', async () => {
    vi.mocked(query).mockResolvedValue([row()]);
    await listRepos();
    await listRepos({ includeRemoved: true });
    const [active, all] = sent();
    expect(active!.sql).toContain('where removed_at is null');
    expect(all!.sql).not.toContain('removed_at is null');
  });

  it('reads a stage left in assist as autonomous, which is all it ever did', async () => {
    vi.mocked(query).mockResolvedValue([row({ stage_modes: { merged: 'assist', spec: 'conditional' } })]);
    const [repo] = await listRepos();
    expect(repo!.stageModes).toEqual({ merged: 'autonomous', spec: 'conditional' });
  });

  it('reads untouched on a stage other than intake or spec as autonomous, which is what the dispatcher did with it', async () => {
    vi.mocked(queryOne).mockResolvedValue(row({ stage_modes: { build: 'untouched', spec: 'untouched' } }));
    const repo = await getRepoByName('openadlc-testbed');
    expect(repo!.stageModes).toEqual({ build: 'autonomous', spec: 'untouched' });
  });

  it('by name, the same way', async () => {
    vi.mocked(queryOne).mockResolvedValue(null);
    await getRepoByName('openadlc-testbed');
    await getRepoByName('openadlc-testbed', { includeRemoved: true });
    const [active, all] = sent();
    expect(active!.sql).toContain('and removed_at is null');
    expect(all!.sql).not.toContain('removed_at is null');
  });

  it('carries the colour, and when it was removed', async () => {
    vi.mocked(query).mockResolvedValue([row({ color: 'teal', removed_at: new Date('2026-09-24T09:00:00Z') })]);
    const [repo] = await listRepos({ includeRemoved: true });
    expect(repo).toMatchObject({ color: 'teal', removedAt: '2026-09-24T09:00:00.000Z' });
  });
});

describe('adding a repository', () => {
  it('gives a new one the next colour nobody has, and the owner it was handed', async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(null) // not known by its full name
      .mockResolvedValueOnce(null) // nor by its name
      .mockResolvedValueOnce(row({ id: 'repo-2', name: 'api', full_name: 'acme/api', color: 'pink' }));
    vi.mocked(query).mockResolvedValueOnce([{ color: 'blue' }, { color: 'amber' }]);

    const { repo, outcome } = await addRepo(INPUT);

    expect(outcome).toBe('added');
    expect(repo.color).toBe('pink');
    const insert = sent().find((one) => one.sql.startsWith('insert into repos'))!;
    expect(insert.params).toEqual(['api', 'acme/api', 'id-builder', 1, JSON.stringify({ merged: 'untouched' }), [], [], 'main', 'pink', null]);
    // Only the colours of repositories OpenADLC works in count: a removed one gave its colour back.
    expect(sent().find((one) => one.sql.startsWith('select color'))!.sql).toContain('where removed_at is null');
  });

  it('brings a removed one back as it was, with its settings and its colour', async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(row({ removed_at: new Date('2026-09-20T00:00:00Z'), color: 'violet', concurrency: 2 }))
      .mockResolvedValueOnce(row({ color: 'violet', concurrency: 2 }));
    vi.mocked(query).mockResolvedValueOnce([{ color: 'blue' }, { color: 'amber' }]);

    const { repo, outcome } = await addRepo({ ...INPUT, name: 'openadlc-testbed', fullName: 'janedoe/openadlc-testbed' });

    expect(outcome).toBe('restored');
    expect(repo).toMatchObject({ color: 'violet', concurrency: 2, removedAt: null });
    const update = sent().find((one) => one.sql.startsWith('update repos'))!;
    expect(update.sql).toContain('removed_at = null');
    // Its owner stays; the builder is only for a repository nobody owns.
    expect(update.sql).toContain('owner_bot_id = coalesce(owner_bot_id, $2)');
    expect(setClause(update.sql)).not.toMatch(/concurrency|stage_modes/);
    expect(update.params).toEqual(['repo-1', 'id-builder', 'violet', 'main']);
    expect(sent().some((one) => one.sql.startsWith('insert'))).toBe(false);
  });

  it('gives one coming back a colour of its own when another repository took its colour meanwhile', async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(row({ removed_at: new Date('2026-09-20T00:00:00Z'), color: 'blue' }))
      .mockResolvedValueOnce(row({ color: 'pink' }));
    vi.mocked(query).mockResolvedValueOnce([{ color: 'blue' }, { color: 'amber' }]);

    await addRepo({ ...INPUT, name: 'openadlc-testbed', fullName: 'janedoe/openadlc-testbed' });

    expect(sent().find((one) => one.sql.startsWith('update repos'))!.params).toEqual(['repo-1', 'id-builder', 'pink', 'main']);
  });

  it('leaves one already here as it is, rather than resetting its settings', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(row({ concurrency: 3 })).mockResolvedValueOnce(row({ concurrency: 3 }));
    const { outcome } = await addRepo({ ...INPUT, fullName: 'Janedoe/OpenADLC-Testbed' });
    expect(outcome).toBe('already');
    // GitHub's names are not case-sensitive, and neither is this.
    expect(sent()[0]!.sql).toContain('where lower(full_name) = lower($1)');
    expect(sent().some((one) => one.sql.startsWith('insert'))).toBe(false);
  });

  it('takes GitHub’s default branch for one already here, or keeps its own when GitHub was not asked', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(row({ concurrency: 3 })).mockResolvedValueOnce(row({ concurrency: 3, default_branch: 'master' }));
    const { repo } = await addRepo({ ...INPUT, fullName: 'janedoe/openadlc-testbed', defaultBranch: 'master' });
    const update = sent().find((one) => one.sql.startsWith('update repos'))!;
    expect(update.sql).toContain('default_branch = coalesce($4, default_branch)');
    expect(update.params.at(-1)).toBe('master');
    expect(setClause(update.sql)).not.toMatch(/concurrency|stage_modes/);
    expect(repo.defaultBranch).toBe('master');

    vi.mocked(queryOne).mockReset();
    vi.mocked(queryOne).mockResolvedValueOnce(row()).mockResolvedValueOnce(row());
    await addRepo({ ...INPUT, fullName: 'janedoe/openadlc-testbed', defaultBranch: null });
    expect(sent().find((one) => one.sql.startsWith('update repos'))!.params.at(-1)).toBeNull();
  });

  it('gives a new one `main` only when GitHub could not be asked', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(row({ name: 'api' }));
    vi.mocked(query).mockResolvedValueOnce([]);
    await addRepo({ ...INPUT, defaultBranch: null });
    expect(sent().find((one) => one.sql.startsWith('insert into repos'))!.params[7]).toBe('main');
  });

  it('refuses one whose name another repository already goes by, instead of overwriting it', async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(row({ name: 'api', full_name: 'janedoe/api' }));

    const refusal = await addRepo(INPUT).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(RepoNameTaken);
    expect((refusal as Error).message).toContain('janedoe/api');
    expect(sent().some((one) => /^(insert|update)/.test(one.sql))).toBe(false);
  });
});

describe('seeding a repository from config/repos.yaml', () => {
  /** The row as the database has it, and the statements sent at it, for a seed run after run. */
  function table(initial: ReturnType<typeof row> | null) {
    let stored = initial;
    // The colours in use, and the audit insert.
    vi.mocked(query).mockResolvedValue([]);
    vi.mocked(queryOne).mockImplementation(async (sql: string, params: readonly unknown[] = []) => {
      const text = sql.replace(/\s+/g, ' ');
      if (/^ ?select .* from repos where name = \$1/.test(text)) return (stored && stored.name === params[0] ? stored : null) as never;
      if (text.trim().startsWith('insert into repos')) {
        stored = row({
          name: params[0], full_name: params[1], owner_bot_id: params[2], concurrency: params[3],
          stage_modes: JSON.parse(String(params[4])), spec_required_labels: params[5], human_review_paths: params[6],
          default_branch: params[7], color: params[8],
        });
        return stored as never;
      }
      if (text.trim().startsWith('update repos set full_name')) {
        stored = row({
          ...stored, full_name: params[1], owner_bot_id: params[2], concurrency: params[3],
          stage_modes: JSON.parse(String(params[4])), spec_required_labels: params[5], human_review_paths: params[6],
          default_branch: params[7],
        });
        return stored as never;
      }
      if (text.trim().startsWith('update repos set concurrency = coalesce')) {
        // The console's change: one stage, merged into the stored ones.
        const patch = params[2] ? JSON.parse(String(params[2])) : {};
        stored = row({ ...stored, stage_modes: { ...stored!.stage_modes, ...patch } });
        return stored as never;
      }
      return null as never;
    });
    return { now: () => stored };
  }

  const audited = () => sent().filter((one) => one.sql.startsWith('insert into audit'));
  const FILE = { name: 'api', fullName: 'acme/api', ownerBotId: 'id-builder' };

  it('gives a new row a colour and the defaults for what the file leaves out', async () => {
    const db = table(null);
    vi.mocked(query).mockResolvedValueOnce([{ color: 'blue' }]);
    const repo = await upsertRepo({ ...FILE, stageModes: { intake: 'untouched' } });
    expect(repo).toMatchObject({ concurrency: 1, defaultBranch: 'main', specRequiredLabels: expect.arrayContaining(['safety']) });
    expect(repo.stageModes).toMatchObject({ spec: 'autonomous', intake: 'untouched' });
    expect(db.now()?.color).not.toBe('blue');
    expect(audited()).toEqual([]);
  });

  it('gives a new row a design pass on every issue when the file names no stage modes', async () => {
    // Under `conditional`, intake seldom put on a spec-required label, so
    // nearly every issue went from intake straight to Build (ADR 0004).
    const db = table(null);
    const repo = await upsertRepo(FILE);
    const everyStage = { intake: 'autonomous', spec: 'autonomous', build: 'autonomous', review: 'autonomous', merged: 'autonomous', done: 'autonomous' };
    expect(repo.stageModes).toEqual(everyStage);
    expect(db.now()?.stage_modes).toEqual(everyStage);
  });

  it('keeps a stored conditional when the file names no stage modes, and audits nothing', async () => {
    // The new default is for a new row: an existing repository keeps what it has.
    const db = table(row({ name: 'api', full_name: 'acme/api', stage_modes: { intake: 'autonomous', spec: 'conditional', build: 'autonomous' } }));
    const repo = await upsertRepo(FILE);
    expect(repo.stageModes.spec).toBe('conditional');
    expect(db.now()?.stage_modes).toMatchObject({ spec: 'conditional' });
    expect(sent().some((one) => one.sql.startsWith('update repos'))).toBe(false);
    expect(audited()).toEqual([]);
  });

  it('keeps a stage a person changed in the console when the file does not name stage modes', async () => {
    // Every setting was written at every start, with the schema's defaults for
    // those left out: a stage set to untouched went back to autonomous.
    const db = table(null);
    await upsertRepo(FILE);
    await updateRepoSettings('api', { stageModes: { intake: 'untouched' } });
    await upsertRepo(FILE);
    expect(db.now()?.stage_modes).toMatchObject({ intake: 'untouched' });
    await upsertRepo({ ...FILE, concurrency: 3 });
    expect(db.now()?.stage_modes).toMatchObject({ intake: 'untouched' });
    expect(db.now()?.concurrency).toBe(3);
  });

  it('lets a setting the file writes win, and audits what it changed, with the seed as actor', async () => {
    table(row({ name: 'api', full_name: 'acme/api', concurrency: 1, stage_modes: { intake: 'untouched', spec: 'conditional' } }));
    await upsertRepo({ ...FILE, concurrency: 2, stageModes: { intake: 'autonomous' } });
    const [line] = audited();
    expect(audited()).toHaveLength(1);
    expect(line!.params.slice(0, 3)).toEqual(['openadlc seed', 'repo.seeded', 'acme/api']);
    const payload = JSON.parse(String(line!.params[3]));
    expect(payload.fields).toEqual(['concurrency', 'stageModes']);
    expect(payload.from.concurrency).toBe(1);
    expect(payload.to.stageModes).toMatchObject({ intake: 'autonomous', spec: 'conditional' });
  });

  it('writes nothing and audits nothing when the file changes nothing', async () => {
    table(row({ name: 'api', full_name: 'acme/api', concurrency: 2 }));
    await upsertRepo({ ...FILE, concurrency: 2 });
    expect(sent().some((one) => one.sql.startsWith('update repos'))).toBe(false);
    expect(audited()).toEqual([]);
  });

  it('refuses an entry whose name another repository has, and leaves that row as it is', async () => {
    // Matched by name alone, the seed rewrote janedoe/api, its issues and tasks
    // with it, into acme/api.
    const db = table(row({ name: 'api', full_name: 'janedoe/api', owner_bot_id: 'id-other' }));
    const refusal = await upsertRepo({ ...FILE, concurrency: 4 }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(RepoNameTaken);
    expect((refusal as Error).message).toContain('janedoe/api');
    expect((refusal as Error).message).toContain('acme/api');
    expect(db.now()).toMatchObject({ full_name: 'janedoe/api', owner_bot_id: 'id-other', concurrency: 1 });
    expect(sent().some((one) => one.sql.startsWith('update repos') || one.sql.startsWith('insert into repos'))).toBe(false);
  });

  it('leaves an existing row’s colour and removal alone', async () => {
    table(row({ name: 'api', full_name: 'acme/api', color: 'amber' }));
    await upsertRepo({ ...FILE, concurrency: 5 });
    const update = sent().find((one) => one.sql.startsWith('update repos set full_name'))!;
    expect(setClause(update.sql)).not.toContain('color');
    expect(setClause(update.sql)).not.toContain('removed_at');
  });
});

describe('removing a repository', () => {
  it('marks when it stopped and deletes nothing', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(row({ removed_at: new Date('2026-09-24T10:00:00Z') }));
    const removed = await removeRepo('openadlc-testbed');
    expect(removed?.removedAt).toBe('2026-09-24T10:00:00.000Z');
    const [statement] = sent();
    expect(statement!.sql).toContain('removed_at = coalesce(removed_at, now())');
    expect(statement!.sql).not.toMatch(/\bdelete\b/);
  });

  it('is null for a repository there is no row for', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(null);
    expect(await removeRepo('nothing')).toBeNull();
  });
});

describe('a repository’s settings', () => {
  it('change its colour, and only while OpenADLC works in it', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(row({ color: 'teal' }));
    const updated = await updateRepoSettings('openadlc-testbed', { color: 'teal' });
    expect(updated?.color).toBe('teal');
    const [statement] = sent();
    expect(statement!.sql).toContain('color = coalesce($4, color)');
    expect(statement!.sql).toContain('where name = $1 and removed_at is null');
    expect(statement!.params).toEqual(['openadlc-testbed', null, null, 'teal', null]);
  });

  it('change its default branch', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(row({ default_branch: 'develop' }));
    const updated = await updateRepoSettings('openadlc-testbed', { defaultBranch: 'develop' });
    expect(updated?.defaultBranch).toBe('develop');
    const [statement] = sent();
    expect(statement!.sql).toContain('default_branch = coalesce($5, default_branch)');
    expect(statement!.params).toEqual(['openadlc-testbed', null, null, null, 'develop']);
  });

  it('take the default branch GitHub reports, by full name, only while OpenADLC works in it', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(row({ default_branch: 'master' }));
    expect((await setDefaultBranch('Janedoe/OpenADLC-Testbed', 'master'))?.defaultBranch).toBe('master');
    const [statement] = sent();
    expect(statement!.sql).toContain('default_branch = $2');
    expect(statement!.sql).toContain('where lower(full_name) = lower($1) and removed_at is null');
    expect(statement!.params).toEqual(['Janedoe/OpenADLC-Testbed', 'master']);

    vi.mocked(queryOne).mockResolvedValueOnce(null);
    expect(await setDefaultBranch('acme/gone', 'main')).toBeNull();
  });

  it('merge the stages given into the stored ones, never replace the map', async () => {
    // The console sends the one stage a person changed; replacing the map
    // with it would drop every other stage's mode.
    vi.mocked(queryOne).mockResolvedValueOnce(row({ stage_modes: { merged: 'autonomous', spec: 'conditional' } }));
    await updateRepoSettings('openadlc-testbed', { stageModes: { spec: 'conditional' } });
    const [statement] = sent();
    expect(statement!.sql).toContain("stage_modes = coalesce(stage_modes, '{}'::jsonb) || coalesce($3::jsonb, '{}'::jsonb)");
    expect(statement!.params).toEqual(['openadlc-testbed', null, JSON.stringify({ spec: 'conditional' }), null, null]);
  });
});

describe('how a repository’s production ships', () => {
  it('reads the recorded choice, and none for a repository nobody asked', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ production_approval: 'reviewers', production_soak_minutes: 0, production_reviewers: ['janedoe'] });
    expect(await getProductionChoice('repo-1')).toEqual({ approval: 'reviewers', soakMinutes: 0, reviewers: ['janedoe'] });
    vi.mocked(queryOne).mockResolvedValueOnce({ production_approval: null, production_soak_minutes: null, production_reviewers: [] });
    expect(await getProductionChoice('repo-2')).toEqual({ approval: null, soakMinutes: null, reviewers: [] });
  });

  it('records all of it at once', async () => {
    vi.mocked(query).mockResolvedValueOnce([]);
    await setProductionChoice('repo-1', { approval: 'auto', soakMinutes: 30, reviewers: [] });
    expect(String(vi.mocked(query).mock.calls[0]![0])).toContain('production_approval = $2, production_soak_minutes = $3, production_reviewers = $4');
    expect(vi.mocked(query).mock.calls[0]![1]).toEqual(['repo-1', 'auto', 30, []]);
  });
});

describe('a repository’s Postgres servers for its tasks', () => {
  const SETTING = { servers: [{ port: 55432, superuser: 'app', password: 'app', database: 'app_db', image: 'pgvector/pgvector:pg16' }], sharedDatabase: false };

  it('reads the setting off its own column, and none as null', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ task_postgres: SETTING }).mockResolvedValueOnce({ task_postgres: null }).mockResolvedValueOnce(null);

    expect(await getTaskPostgres('repo-1')).toEqual(SETTING);
    expect(await getTaskPostgres('repo-1')).toBeNull();
    expect(await getTaskPostgres('gone')).toBeNull();
    expect(sent()[0]).toEqual({ sql: 'select task_postgres from repos where id = $1', params: ['repo-1'] });
  });

  it('writes the whole setting as JSON, or clears it, and touches no other column', async () => {
    vi.mocked(query).mockResolvedValue([]);

    await setTaskPostgres('repo-1', SETTING);
    await setTaskPostgres('repo-1', null);

    expect(sent()).toEqual([
      { sql: 'update repos set task_postgres = $2, updated_at = now() where id = $1', params: ['repo-1', JSON.stringify(SETTING)] },
      { sql: 'update repos set task_postgres = $2, updated_at = now() where id = $1', params: ['repo-1', null] },
    ]);
  });
});

describe('a repository’s host check', () => {
  it('reads as none while no command is set, and as the row says once one is', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ host_check_command: null, host_check_timeout_minutes: 60, host_check_required: true });
    await expect(getHostCheck('repo-1')).resolves.toBeNull();
    vi.mocked(queryOne).mockResolvedValueOnce({ host_check_command: 'make host-ci', host_check_timeout_minutes: 90, host_check_required: false });
    await expect(getHostCheck('repo-1')).resolves.toEqual({ command: 'make host-ci', timeoutMinutes: 90, required: false });
  });

  it('is written whole, and null clears only the command', async () => {
    vi.mocked(query).mockResolvedValue([]);
    await setHostCheck('repo-1', { command: 'make host-ci', timeoutMinutes: 90, required: true });
    await setHostCheck('repo-1', null);
    expect(vi.mocked(query).mock.calls.map(([, params]) => params)).toEqual([['repo-1', 'make host-ci', 90, true], ['repo-1']]);
    expect(String(vi.mocked(query).mock.calls[1]?.[0])).toContain('host_check_command = null');
  });
});

describe('a repository’s release recipe', () => {
  const RECIPE = {
    command: 'make release',
    artifact: 'build/App.zip',
    versionFile: 'VERSION',
    versionKey: null,
    releaseRepo: 'acme/app-releases',
    timeoutMinutes: 240,
    manifestAsset: 'app-manifest.json',
  };

  it('reads the manifest asset’s name, null where the row has none', async () => {
    const row = {
      release_command: 'make release',
      release_artifact: 'build/App.zip',
      release_version_file: 'VERSION',
      release_version_key: null,
      release_repo: null,
      release_timeout_minutes: 180,
    };
    vi.mocked(queryOne).mockResolvedValueOnce({ ...row, release_manifest_asset: null });
    await expect(getRelease('repo-1')).resolves.toMatchObject({ manifestAsset: null });
    vi.mocked(queryOne).mockResolvedValueOnce({ ...row, release_manifest_asset: 'app-manifest.json' });
    await expect(getRelease('repo-1')).resolves.toMatchObject({ manifestAsset: 'app-manifest.json' });
    expect(String(vi.mocked(queryOne).mock.calls.at(-1)?.[0])).toContain('release_manifest_asset');
    expect(DEFAULT_MANIFEST_ASSET).toBe('manifest.json');
  });

  it('lists every repository set to release, with where it publishes', async () => {
    vi.mocked(query).mockResolvedValueOnce([
      { id: 'r1', full_name: 'acme/app', release_repo: 'acme/app-releases' },
      { id: 'r2', full_name: 'acme/tool', release_repo: null },
    ]);
    await expect(releasing()).resolves.toEqual([
      { id: 'r1', fullName: 'acme/app', releaseRepo: 'acme/app-releases' },
      { id: 'r2', fullName: 'acme/tool', releaseRepo: null },
    ]);
    const sql = String(vi.mocked(query).mock.calls.at(-1)?.[0]);
    expect(sql).toContain('release_command is not null');
    expect(sql).toContain('removed_at is null');
  });

  it('reads as none while no command is set, and as the row says once one is', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({
      release_command: null,
      release_artifact: null,
      release_version_file: null,
      release_version_key: null,
      release_repo: null,
      release_timeout_minutes: 180,
    });
    await expect(getRelease('repo-1')).resolves.toBeNull();
    vi.mocked(queryOne).mockResolvedValueOnce({
      release_command: 'make release',
      release_artifact: 'build/App.zip',
      release_version_file: 'VERSION',
      release_version_key: null,
      release_repo: 'acme/app-releases',
      release_timeout_minutes: 240,
      release_manifest_asset: 'app-manifest.json',
    });
    await expect(getRelease('repo-1')).resolves.toEqual(RECIPE);
  });

  it('is written whole, and null clears only the command', async () => {
    vi.mocked(query).mockResolvedValue([]);
    await setRelease('repo-1', RECIPE);
    await setRelease('repo-1', null);
    expect(vi.mocked(query).mock.calls.map(([, params]) => params)).toEqual([
      ['repo-1', 'make release', 'build/App.zip', 'VERSION', null, 'acme/app-releases', 240, 'app-manifest.json'],
      ['repo-1'],
    ]);
    expect(String(vi.mocked(query).mock.calls[1]?.[0])).toContain('release_command = null');
  });

  it('names a repository OpenADLC works in that releases, or none', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(null);
    await expect(anyRelease()).resolves.toBeNull();
    vi.mocked(queryOne).mockResolvedValueOnce({ full_name: 'acme/app' });
    await expect(anyRelease()).resolves.toBe('acme/app');
    const sql = String(vi.mocked(queryOne).mock.calls.at(-1)?.[0]);
    expect(sql).toContain('release_command is not null');
    expect(sql).toContain('removed_at is null');
  });
});

/**
 * A transaction's client: answers the row lock, the name check and the
 * update as `rows` say, records every statement, and fails the one `failOn`
 * matches, as Postgres would mid-transaction.
 */
function transaction(rows: { locked: ReturnType<typeof row> | null; taken?: ReturnType<typeof row> | null }, failOn?: RegExp) {
  const statements: { sql: string; params: unknown[] }[] = [];
  const outcome: { committed: boolean; rolledBack: boolean } = { committed: false, rolledBack: false };
  const client = {
    query: vi.fn(async (text: string, params: unknown[] = []) => {
      const sql = text.replace(/\s+/g, ' ').trim();
      statements.push({ sql, params });
      if (failOn?.test(sql)) throw Object.assign(new Error('duplicate key value violates unique constraint "threads_bot_id_subject_ref_key"'), { code: '23505' });
      if (sql.includes('for update')) return { rows: rows.locked ? [rows.locked] : [] };
      if (sql.includes('where id <> $1')) return { rows: rows.taken ? [rows.taken] : [] };
      if (sql.startsWith('update repos set full_name')) {
        const [, fullName, name, githubId] = params as string[];
        return { rows: [{ ...rows.locked, full_name: fullName, name, github_id: rows.locked?.github_id ?? githubId }] };
      }
      return { rows: [] };
    }),
  };
  vi.mocked(withTransaction).mockReset();
  vi.mocked(withTransaction).mockImplementation(async (fn) => {
    try {
      const result = await fn(client as never);
      outcome.committed = true;
      return result;
    } catch (error) {
      outcome.rolledBack = true;
      throw error;
    }
  });
  return { statements, outcome };
}

describe('following a repository GitHub moved', () => {
  const API = { locked: row({ id: 'repo-7', name: 'api', full_name: 'acme/api', github_id: '42', color: 'pink', concurrency: 3 }) };

  it('reads a repository by GitHub’s id, and only one OpenADLC works in unless asked', async () => {
    vi.mocked(queryOne).mockResolvedValue(row({ github_id: '42' }));
    expect((await getRepoByGithubId('42'))?.githubId).toBe('42');
    expect(sent()[0]).toMatchObject({ params: ['42'] });
    expect(sent()[0]!.sql).toContain('where github_id = $1 and removed_at is null');
    await getRepoByGithubId('42', { includeRemoved: true });
    expect(sent()[1]!.sql).not.toContain('removed_at is null');
  });

  it('reads a row with no id as before, its id null', async () => {
    vi.mocked(query).mockResolvedValue([row()]);
    expect((await listRepos())[0]?.githubId).toBeNull();
  });

  it('moves a transferred repository in place: its full name, its plan limits and its id stay with the row', async () => {
    const { statements, outcome } = transaction(API);

    const result = await moveRepo({ repoId: 'repo-7', fullName: 'janedoe/api', githubId: '42', source: 'reconcile' });

    expect(outcome.committed).toBe(true);
    expect(result).toMatchObject({ outcome: 'moved', from: 'acme/api', repo: { id: 'repo-7', fullName: 'janedoe/api', name: 'api', githubId: '42', color: 'pink', concurrency: 3 } });
    const update = statements.find((one) => one.sql.startsWith('update repos set full_name'))!;
    expect(update.params).toEqual(['repo-7', 'janedoe/api', 'api', '42']);
    expect(statements.find((one) => one.sql.startsWith('update repo_plan_limits'))).toMatchObject({ params: ['acme/api', 'janedoe/api'] });
    expect(statements.find((one) => one.sql.startsWith('update repos set release_repo'))).toMatchObject({ params: ['acme/api', 'janedoe/api'] });
    // A transfer keeps the short name, so no ref is rewritten.
    expect(statements.some((one) => one.sql.includes('subject_ref ='))).toBe(false);
  });

  it('records the move in the same transaction, with both names, for the board and the log', async () => {
    const { statements } = transaction(API);
    await moveRepo({ repoId: 'repo-7', fullName: 'janedoe/api', githubId: '42', source: 'webhook' });
    const audit = statements.find((one) => one.sql.startsWith('insert into audit'))!;
    expect(audit.params.slice(0, 3)).toEqual(['openadlc', 'repo.moved', 'janedoe/api']);
    expect(JSON.parse(String(audit.params[3]))).toEqual({
      repoId: 'repo-7',
      githubId: '42',
      from: 'acme/api',
      to: 'janedoe/api',
      fromName: 'api',
      toName: 'api',
      source: 'webhook',
    });
    // Nothing outside the transaction: the audit helper writes on the pool.
    expect(vi.mocked(query)).not.toHaveBeenCalled();
  });

  it('rewrites the name# and name@ refs of this repository’s tasks, threads, attachments and inbox on a rename', async () => {
    const { statements } = transaction(API);

    const result = await moveRepo({ repoId: 'repo-7', fullName: 'acme/api2', githubId: '42', source: 'webhook' });

    expect(result?.repo).toMatchObject({ name: 'api2', fullName: 'acme/api2' });
    const rewrites = statements.filter((one) => one.sql.includes('set subject_ref ='));
    expect(rewrites.map((one) => /^update (\w+)/.exec(one.sql)?.[1])).toEqual(['tasks', 'threads', 'attachments', 'task_inbox']);
    for (const rewrite of rewrites) {
      expect(rewrite.params).toEqual(['api', 'api2', 'repo-7']);
      // `api#7` and `api@abc1234` match; `api-docs#3` does not, and no `like`
      // reads a `_` in a name as any character.
      expect(rewrite.sql).toContain("left(subject_ref, length($1::text) + 1) in ($1::text || '#', $1::text || '@')");
      expect(rewrite.sql).not.toMatch(/\blike\b/);
      expect(rewrite.sql).toContain('$2::text || substr(subject_ref, length($1::text) + 1)');
    }
    expect(rewrites.slice(0, 3).every((one) => one.sql.includes('where repo_id = $3'))).toBe(true);
    expect(rewrites[3]!.sql).toContain('task_id in (select id from tasks where repo_id = $3)');
  });

  it('counts a change of case alone as a move', async () => {
    const { statements } = transaction(API);
    const result = await moveRepo({ repoId: 'repo-7', fullName: 'acme/API', source: 'reconcile' });
    expect(result?.outcome).toBe('moved');
    expect(statements.filter((one) => one.sql.includes('set subject_ref =')).length).toBe(4);
    // The plan limits row is the same one, only respelled: nothing under the new name is cleared first.
    expect(statements.some((one) => one.sql.startsWith('delete from repo_plan_limits'))).toBe(false);
  });

  it('changes nothing for a name already the row’s', async () => {
    const { statements } = transaction(API);
    const result = await moveRepo({ repoId: 'repo-7', fullName: 'acme/api', source: 'reconcile' });
    expect(result?.outcome).toBe('unchanged');
    expect(statements.some((one) => /^(update|insert|delete)/.test(one.sql))).toBe(false);
  });

  it('refuses a name another row holds, by full name or by short name, and changes nothing', async () => {
    const { statements, outcome } = transaction({ ...API, taken: row({ id: 'repo-9', name: 'api2', full_name: 'someone/api2' }) });

    const refusal = await moveRepo({ repoId: 'repo-7', fullName: 'acme/api2', source: 'webhook' }).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(RepoNameTaken);
    expect((refusal as Error).message).toContain('someone/api2');
    expect((refusal as Error).message).toContain('acme/api2');
    expect(outcome.rolledBack).toBe(true);
    expect(statements.some((one) => /^(update|insert|delete)/.test(one.sql))).toBe(false);
    const check = statements.find((one) => one.sql.includes('where id <> $1'))!;
    expect(check.sql).toContain('lower(full_name) = lower($2) or lower(name) = lower($3)');
    // Removed rows are names too.
    expect(check.sql.slice(check.sql.indexOf(' where '))).not.toContain('removed_at');
  });

  it('rolls everything back when a later statement fails: the row and its plan limits stay as they were', async () => {
    const { outcome } = transaction(API, /^update threads/);
    const failure = await moveRepo({ repoId: 'repo-7', fullName: 'acme/api2', source: 'webhook' }).catch((error: unknown) => error);
    expect((failure as Error).message).toContain('threads');
    expect(outcome).toEqual({ committed: false, rolledBack: true });
  });

  it('is null for a row there is none of', async () => {
    transaction({ locked: null });
    await expect(moveRepo({ repoId: 'gone', fullName: 'janedoe/api', source: 'reconcile' })).resolves.toBeNull();
  });
});

describe('storing GitHub’s id of a repository', () => {
  it('stores it only on a row that has none', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ github_id: '42' });
    await expect(setGithubId('repo-7', '42')).resolves.toBe('set');
    expect(sent()[0]!.sql).toContain('where id = $1 and github_id is null');
  });

  it('says whether the row already held it or another', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(null).mockResolvedValueOnce({ github_id: '42' });
    await expect(setGithubId('repo-7', '42')).resolves.toBe('already');
    vi.mocked(queryOne).mockResolvedValueOnce(null).mockResolvedValueOnce({ github_id: '7' });
    await expect(setGithubId('repo-7', '42')).resolves.toBe('other');
  });

  it('reports the row that already holds the id, rather than throwing', async () => {
    vi.mocked(queryOne)
      .mockRejectedValueOnce(Object.assign(new Error('duplicate key value violates unique constraint "repos_github_id"'), { code: '23505' }))
      .mockResolvedValueOnce(row({ id: 'repo-2', name: 'api', full_name: 'janedoe/api', github_id: '42' }));
    const outcome = await setGithubId('repo-7', '42');
    expect(outcome).toMatchObject({ conflict: { id: 'repo-2', fullName: 'janedoe/api' } });
  });
});

describe('adding a repository GitHub moved', () => {
  it('moves and restores the removed row that holds its id, instead of refusing it as a namesake', async () => {
    const holder = row({ id: 'repo-7', name: 'api', full_name: 'acme/api', github_id: '42', removed_at: new Date('2026-11-01T00:00:00Z') });
    vi.mocked(queryOne).mockResolvedValueOnce(holder).mockResolvedValueOnce({ ...holder, full_name: 'janedoe/api', removed_at: null });
    vi.mocked(query).mockResolvedValueOnce([]);
    const { statements } = transaction({ locked: holder });

    const { repo, outcome } = await addRepo({ ...INPUT, fullName: 'janedoe/api', githubId: '42' });

    expect(outcome).toBe('restored');
    expect(repo).toMatchObject({ id: 'repo-7', fullName: 'janedoe/api' });
    expect(vi.mocked(queryOne).mock.calls[0]?.[1]).toEqual(['42']);
    const audit = statements.find((one) => one.sql.startsWith('insert into audit'))!;
    expect(JSON.parse(String(audit.params[3]))).toMatchObject({ from: 'acme/api', to: 'janedoe/api', source: 'add' });
    expect(sent().some((one) => one.sql.startsWith('insert into repos'))).toBe(false);
  });

  it('finds the active row that holds its id as already here', async () => {
    const holder = row({ id: 'repo-7', name: 'api', full_name: 'acme/api', github_id: '42' });
    vi.mocked(queryOne).mockResolvedValueOnce(holder).mockResolvedValueOnce({ ...holder, full_name: 'janedoe/api' });
    transaction({ locked: holder });
    const { outcome } = await addRepo({ ...INPUT, fullName: 'janedoe/api', githubId: '42' });
    expect(outcome).toBe('already');
  });

  it('still refuses a different repository that takes a stored short name', async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(null) // no row holds id 99
      .mockResolvedValueOnce(null) // nor the full name
      .mockResolvedValueOnce(row({ name: 'api', full_name: 'janedoe/api', github_id: '42' }));
    const refusal = await addRepo({ ...INPUT, fullName: 'someone/api', githubId: '99' }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(RepoNameTaken);
    expect(vi.mocked(withTransaction)).not.toHaveBeenCalled();
  });

  it('refuses a stored full name that GitHub says is now another repository', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(null).mockResolvedValueOnce(row({ name: 'api', full_name: 'acme/api', github_id: '42' }));
    const refusal = await addRepo({ ...INPUT, githubId: '99' }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(RepoNameTaken);
    expect(sent().some((one) => /^(insert|update)/.test(one.sql))).toBe(false);
  });

  it('stores the id on a row found by name that had none, and on a new row', async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce(null) // no row holds id 42
      .mockResolvedValueOnce(row({ name: 'api', full_name: 'acme/api' }))
      .mockResolvedValueOnce({ github_id: '42' })
      .mockResolvedValueOnce(row({ name: 'api', full_name: 'acme/api', github_id: '42' }));
    await addRepo({ ...INPUT, githubId: '42' });
    expect(sent().find((one) => one.sql.includes('set github_id = $2'))).toMatchObject({ params: ['repo-1', '42'] });

    vi.mocked(queryOne).mockReset();
    vi.mocked(queryOne).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(row({ name: 'api' }));
    vi.mocked(query).mockResolvedValueOnce([]);
    await addRepo({ ...INPUT, githubId: '42' });
    expect(sent().find((one) => one.sql.startsWith('insert into repos'))!.params.at(-1)).toBe('42');
  });
});
