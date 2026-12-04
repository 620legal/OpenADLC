import { installationTokenForRepositoryId, type AppApi, type AppCredentials, type GitHubClient } from '@openadlc/github';
import type { repos } from '@openadlc/db';

/**
 * Following a repository GitHub transferred to another owner or renamed
 * (#428, docs/adr/0104).
 *
 * Every read in the install finds a repository by its name, so a move on
 * GitHub dropped its deliveries as a stranger's, and adding it under the new
 * name was refused as a namesake of itself. GitHub's numeric id survives a
 * move, so the row holds it (`repos.github_id`) and the move is followed by
 * it: GitHub is asked what the id is called now, and that answer, never the
 * name a delivery carries, is what the row takes. A redelivered event can
 * carry a name the repository no longer has, and stored, it would move the
 * row back.
 *
 * The reconcile finds a move alone (`followRepoMoves`, beside the default
 * branch sync); a `repository` delivery, sent only to an app subscribed to
 * it, finds it at once (`Webhooks.ours`). Both go through `RepoMoves.follow`,
 * the one writer.
 */

/** Something that can ask GitHub: a client as the app, or as the automation account. */
export type Asker = () => Promise<Pick<GitHubClient, 'request'> | null>;

/** A repository as GitHub names it now. */
export interface GithubRepository {
  /** GitHub's numeric id, as a decimal string. */
  id: string;
  fullName: string;
}

function repositoryFrom(answer: unknown): GithubRepository | null {
  const { id, full_name: fullName } = (answer ?? {}) as { id?: unknown; full_name?: unknown };
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof fullName !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(fullName)) return null;
  return { id: String(id), fullName };
}

async function read(path: string, askers: readonly Asker[], accept: (found: GithubRepository) => boolean): Promise<GithubRepository | null> {
  for (const ask of askers) {
    const client = await ask().catch(() => null);
    if (!client) continue;
    const found = await client
      .request<unknown>('GET', path)
      .then(repositoryFrom)
      .catch(() => null);
    if (found && accept(found)) return found;
  }
  return null;
}

/**
 * What GitHub calls repository `id` now, asked of each client in turn, by
 * the id rather than a name so it does not depend on GitHub's redirect from
 * an old name. Null when none answers. Never throws.
 */
export function readRepositoryById(id: string, askers: readonly Asker[]): Promise<GithubRepository | null> {
  return read(`/repositories/${id}`, askers, (found) => found.id === id);
}

/**
 * GitHub's id and current name for a repository by a name it had: GitHub
 * redirects an old name to the same repository, and only to it. Null when
 * none answers. Never throws.
 */
export function readRepositoryByName(fullName: string, askers: readonly Asker[]): Promise<GithubRepository | null> {
  return read(`/repos/${fullName}`, askers, () => true);
}

/**
 * A client as the app on the installation that holds repository `id`,
 * wherever it moved: after a transfer, the old owner's installation no
 * longer holds it, and `/repos/{old name}/installation` cannot say whose
 * does (`installationTokenForRepositoryId`). Null without the app's
 * credentials, or when no installation holds it.
 */
export function appAskerById(api: AppApi, credentials: () => Promise<AppCredentials | null>, id: string): Asker {
  return async () => {
    const held = await credentials();
    if (!held) return null;
    const { token } = await installationTokenForRepositoryId(api, held, id);
    return { request: <T,>(method: string, path: string, body?: unknown) => api.request<T>(method, path, token, body) };
  };
}

/** A row as the mover needs it. */
export type MovableRepo = Pick<repos.RepoRecord, 'id' | 'fullName' | 'githubId'>;

export type FollowResult =
  | { outcome: 'moved'; from: string; to: string }
  | { outcome: 'unchanged' | 'unanswered' | 'no-id' | 'throttled' }
  | { outcome: 'refused'; to: string; reason: string };

export interface RepoMovesDeps {
  /** GitHub's answer for an id: `readRepositoryById` with the askers it needs. */
  readById(id: string): Promise<GithubRepository | null>;
  /** `repos.moveRepo`. */
  move(input: Parameters<typeof repos.moveRepo>[0]): Promise<Awaited<ReturnType<typeof repos.moveRepo>>>;
  /** Forgets what was learned about where the app reaches: it was learned under the old name. */
  forgetReach?(): void;
  now?(): number;
  log?(line: string): void;
}

/** How long a row's lookup stands before GitHub is asked again: a delivery under a stale name asks once, not per delivery. */
export const FOLLOW_INTERVAL_MS = 60_000;

/**
 * The one writer of a move. A row is asked about at most once a minute, and
 * a call for a row already being asked about joins that one.
 */
export class RepoMoves {
  private readonly asked = new Map<string, number>();
  private readonly going = new Map<string, Promise<FollowResult>>();

  constructor(private readonly deps: RepoMovesDeps) {}

  follow(repo: MovableRepo, source: repos.MoveSource): Promise<FollowResult> {
    const id = repo.githubId;
    if (!id) return Promise.resolve({ outcome: 'no-id' });
    const going = this.going.get(repo.id);
    if (going) return going;
    const now = (this.deps.now ?? Date.now)();
    const last = this.asked.get(repo.id);
    if (last !== undefined && now - last < FOLLOW_INTERVAL_MS) return Promise.resolve({ outcome: 'throttled' });
    this.asked.set(repo.id, now);
    const run = this.ask(repo, id, source).finally(() => this.going.delete(repo.id));
    this.going.set(repo.id, run);
    return run;
  }

  private async ask(repo: MovableRepo, id: string, source: repos.MoveSource): Promise<FollowResult> {
    const log = this.deps.log ?? ((line: string) => console.log(line));
    // No answer, an error or a 404 is no answer: the row stays as it is.
    const github = await this.deps.readById(id).catch(() => null);
    if (!github) return { outcome: 'unanswered' };
    if (github.fullName === repo.fullName) return { outcome: 'unchanged' };
    try {
      const moved = await this.deps.move({ repoId: repo.id, fullName: github.fullName, githubId: id, source });
      if (!moved || moved.outcome === 'unchanged') return { outcome: 'unchanged' };
      this.deps.forgetReach?.();
      log(`[bridge] ${moved.from} moved on GitHub to ${github.fullName}; followed`);
      return { outcome: 'moved', from: moved.from, to: github.fullName };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      log(`[bridge] ${repo.fullName} moved on GitHub to ${github.fullName}, and was not followed: ${reason}`);
      return { outcome: 'refused', to: github.fullName, reason };
    }
  }
}

/**
 * The reconcile's step, before the default branch sync so that reads the new
 * name: each repository OpenADLC works in is asked after by its id, and one
 * with no id yet has it filled in from its stored name first. Says only what
 * it changed, in the default branch sync's words.
 */
export async function followRepoMoves(deps: {
  repositories: () => Promise<readonly MovableRepo[]>;
  moves: Pick<RepoMoves, 'follow'>;
  readByName(fullName: string): Promise<GithubRepository | null>;
  setGithubId: typeof repos.setGithubId;
}): Promise<string[]> {
  const actions: string[] = [];
  const report = (repo: MovableRepo, followed: FollowResult): void => {
    if (followed.outcome === 'moved') actions.push(`${followed.from}: moved on GitHub to ${followed.to}; followed`);
    if (followed.outcome === 'refused') actions.push(`${repo.fullName}: moved on GitHub to ${followed.to}, and was not followed: ${followed.reason}`);
  };
  for (const repo of await deps.repositories()) {
    try {
      if (repo.githubId) {
        report(repo, await deps.moves.follow(repo, 'reconcile'));
        continue;
      }
      const github = await deps.readByName(repo.fullName).catch(() => null);
      if (!github) continue;
      const stored = await deps.setGithubId(repo.id, github.id);
      if (typeof stored === 'object') {
        actions.push(`${repo.fullName} is the same GitHub repository as ${stored.conflict.fullName}; left without an id`);
        continue;
      }
      if (stored === 'other') continue;
      if (github.fullName.toLowerCase() === repo.fullName.toLowerCase()) continue;
      // GitHub redirected the stored name, which it does only for the same
      // repository: it moved before the row had its id. Followed as any move
      // is, by the id now stored.
      report(repo, await deps.moves.follow({ ...repo, githubId: github.id }, 'reconcile'));
    } catch (error) {
      actions.push(`${repo.fullName}: whether GitHub moved it could not be followed: ${error instanceof Error ? error.message : error}`);
    }
  }
  return actions;
}
