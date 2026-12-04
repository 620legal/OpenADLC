import { REPO_DEFAULTS, nextRepoColor, normaliseStageModes, type Repo, type RepoColor, type StageKey, type StageMode } from '@openadlc/shared';
import type { PoolClient } from 'pg';
import { query, queryOne, withTransaction } from '../client.js';
import { audit } from './audit.js';

interface RepoRow {
  id: string;
  name: string;
  full_name: string;
  owner_bot_id: string | null;
  concurrency: number;
  stage_modes: Record<StageKey, StageMode>;
  spec_required_labels: string[];
  human_review_paths: string[];
  default_branch: string;
  color: string;
  removed_at: Date | null;
  github_id?: string | null;
}

const COLUMNS = `id, name, full_name, owner_bot_id, concurrency, stage_modes,
         spec_required_labels, human_review_paths, default_branch, color, removed_at, github_id`;

const SELECT = `
  select ${COLUMNS}
  from repos
`;

export interface RepoRecord extends Repo {
  humanReviewPaths: string[];
  /** A name from `REPO_COLORS`; the console decides what it looks like. */
  color: string;
  /** When it was removed from OpenADLC. Null for a repository OpenADLC works in. */
  removedAt: string | null;
  /**
   * GitHub's numeric id of the repository, as a decimal string: what a move
   * on GitHub is followed by (`migrations/0177_repo_github_id.sql`,
   * docs/adr/0104). Null until GitHub has been asked.
   */
  githubId?: string | null;
}

function toRepo(row: RepoRow): RepoRecord {
  return {
    id: row.id,
    name: row.name,
    fullName: row.full_name,
    ownerBotId: row.owner_bot_id,
    concurrency: row.concurrency,
    // `assist` reads as `autonomous`; see `normaliseStageMode`.
    stageModes: normaliseStageModes(row.stage_modes),
    specRequiredLabels: row.spec_required_labels,
    humanReviewPaths: row.human_review_paths,
    defaultBranch: row.default_branch,
    color: row.color,
    removedAt: row.removed_at ? row.removed_at.toISOString() : null,
    githubId: row.github_id ?? null,
  };
}

/**
 * Whether a read sees repositories removed from OpenADLC.
 *
 * It does not unless it asks. A removed repository is one OpenADLC no longer
 * works in, so everything that looks for work — the dispatcher, the sweeps,
 * the merge line, a webhook — finds it no more, exactly as it would find a
 * repository nobody ever added. What reads history asks for it: a thread
 * about one of its issues, or a paused task in it being answered.
 */
export interface RepoReadOptions {
  includeRemoved?: boolean;
}

const ACTIVE = 'removed_at is null';

export async function listRepos(options: RepoReadOptions = {}): Promise<RepoRecord[]> {
  const rows = await query<RepoRow>(`${SELECT} ${options.includeRemoved ? '' : `where ${ACTIVE}`} order by name`);
  return rows.map(toRepo);
}

/**
 * A repository by its name, or by `owner/name`. GitHub's names ignore case, so
 * `owner/name` does too: a delivery names the repository as GitHub spells it,
 * which need not be how it was typed into OpenADLC.
 */
export async function getRepoByName(name: string, options: RepoReadOptions = {}): Promise<RepoRecord | null> {
  const row = await queryOne<RepoRow>(
    `${SELECT} where (name = $1 or lower(full_name) = lower($1)) ${options.includeRemoved ? '' : `and ${ACTIVE}`}`,
    [name],
  );
  return row ? toRepo(row) : null;
}

/**
 * A repository by GitHub's id of it (`migrations/0177_repo_github_id.sql`):
 * the one read a move on GitHub cannot fool, since a transfer or a rename
 * changes the name and keeps the id.
 */
export async function getRepoByGithubId(githubId: string, options: RepoReadOptions = {}): Promise<RepoRecord | null> {
  const row = await queryOne<RepoRow>(`${SELECT} where github_id = $1 ${options.includeRemoved ? '' : `and ${ACTIVE}`}`, [githubId]);
  return row ? toRepo(row) : null;
}

/**
 * What storing a GitHub id came to: stored now, already this one, the row
 * holding another id already, or another row holding this one, which is the
 * same GitHub repository under a second row and is reported, never thrown.
 */
export type SetGithubIdOutcome = 'set' | 'already' | 'other' | { conflict: RepoRecord };

/** Postgres's code for a unique violation. */
const UNIQUE_VIOLATION = '23505';

/**
 * Stores GitHub's id for a row that has none yet. A row's id is never
 * replaced: that would let a different repository that took the name take
 * the row over with it.
 */
export async function setGithubId(repoId: string, githubId: string): Promise<SetGithubIdOutcome> {
  try {
    const stored = await queryOne<{ github_id: string }>(
      'update repos set github_id = $2, updated_at = now() where id = $1 and github_id is null returning github_id',
      [repoId, githubId],
    );
    if (stored) return 'set';
  } catch (error) {
    if ((error as { code?: string }).code !== UNIQUE_VIOLATION) throw error;
    const holder = await queryOne<RepoRow>(`${SELECT} where github_id = $1`, [githubId]);
    if (holder) return { conflict: toRepo(holder) };
    throw error;
  }
  const current = await queryOne<{ github_id: string | null }>('select github_id from repos where id = $1', [repoId]);
  return current?.github_id === githubId ? 'already' : 'other';
}

/** Where a move was heard of: a delivery, the reconcile, or a person adding the repository under its new name. */
export type MoveSource = 'webhook' | 'reconcile' | 'add';

/** Who the audit log says moved a repository: OpenADLC itself, following GitHub. */
export const MOVE_ACTOR = 'openadlc';

export interface MoveResult {
  outcome: 'moved' | 'unchanged';
  repo: RepoRecord;
  /** The full name the row had before. */
  from: string;
}

/**
 * The refs that carry a repository's short name (`name#12`, `name@abc1234`)
 * and are resolved back to it by name (`parseRef`): a rename that left them
 * would cut the repository's tasks and threads off from it. Matched with
 * `left(…) in (…)`, not `like`: a name may hold `_`, which `like` reads as any
 * character.
 */
const REF_TABLES = [
  { table: 'tasks', where: 'repo_id = $3' },
  { table: 'threads', where: 'repo_id = $3' },
  { table: 'attachments', where: 'repo_id = $3' },
  { table: 'task_inbox', where: 'task_id in (select id from tasks where repo_id = $3)' },
] as const;

async function rewriteRefs(client: PoolClient, repoId: string, oldName: string, newName: string): Promise<void> {
  for (const { table, where } of REF_TABLES) {
    await client.query(
      `update ${table} set subject_ref = $2::text || substr(subject_ref, length($1::text) + 1)
       where ${where} and left(subject_ref, length($1::text) + 1) in ($1::text || '#', $1::text || '@')`,
      [oldName, newName, repoId],
    );
  }
}

/**
 * Follows a repository GitHub transferred or renamed: the row takes the full
 * name GitHub answered for its id, and keeps its id, settings, issues, tasks
 * and history. One transaction covers the row, the plan limits and any release
 * recipe that publishes to it by name, the refs a rename changes, and the
 * `repo.moved` audit row the board's activity reads. Either all of them
 * change or none do.
 *
 * A name another row holds, removed or not, by full name or by short name,
 * is refused with `RepoNameTaken` and changes nothing: OpenADLC names a
 * repository by its short name alone. A rename into a ref a thread already
 * has is refused too, by the threads' unique constraint. The name given is
 * GitHub's answer to a lookup by id, never a delivery's
 * (`apps/bridge/src/repo-move.ts`).
 */
export async function moveRepo(input: {
  repoId: string;
  fullName: string;
  githubId?: string | null;
  actor?: string;
  source: MoveSource;
}): Promise<MoveResult | null> {
  return withTransaction(async (client) => {
    const locked = (await client.query<RepoRow>(`${SELECT} where id = $1 for update`, [input.repoId])).rows[0];
    if (!locked) return null;
    const from = locked.full_name;
    if (from === input.fullName) return { outcome: 'unchanged' as const, repo: toRepo(locked), from };

    const name = input.fullName.slice(input.fullName.indexOf('/') + 1);
    const taken = (
      await client.query<RepoRow>(`${SELECT} where id <> $1 and (lower(full_name) = lower($2) or lower(name) = lower($3)) limit 1`, [
        input.repoId,
        input.fullName,
        name,
      ])
    ).rows[0];
    if (taken) throw new RepoNameTaken(input.fullName, toRepo(taken));

    const moved = (
      await client.query<RepoRow>(
        `update repos set full_name = $2, name = $3, github_id = coalesce(github_id, $4), updated_at = now()
         where id = $1
         returning ${COLUMNS}`,
        [input.repoId, input.fullName, name, input.githubId ?? null],
      )
    ).rows[0];
    if (!moved) throw new Error(`failed to move repo ${from}`);

    if (from.toLowerCase() !== input.fullName.toLowerCase()) {
      // A refusal left under the new name, by a repository long gone, would
      // stand in the way of the primary key.
      await client.query('delete from repo_plan_limits where lower(repo_full_name) = lower($1)', [input.fullName]);
    }
    await client.query('update repo_plan_limits set repo_full_name = $2 where lower(repo_full_name) = lower($1)', [from, input.fullName]);
    await client.query('update repos set release_repo = $2, updated_at = now() where lower(release_repo) = lower($1)', [from, input.fullName]);
    if (locked.name !== name) await rewriteRefs(client, input.repoId, locked.name, name);

    await client.query('insert into audit (actor, action, target, payload) values ($1,$2,$3,$4)', [
      input.actor ?? MOVE_ACTOR,
      'repo.moved',
      input.fullName,
      JSON.stringify({
        repoId: input.repoId,
        githubId: moved.github_id ?? null,
        from,
        to: input.fullName,
        fromName: locked.name,
        toName: name,
        source: input.source,
      }),
    ]);
    return { outcome: 'moved' as const, repo: toRepo(moved), from };
  });
}

/** The colours of the repositories OpenADLC works in, for the next one to be given its own. */
async function colorsInUse(): Promise<string[]> {
  const rows = await query<{ color: string }>(`select color from repos where ${ACTIVE}`);
  return rows.map((row) => row.color);
}

interface RepoInput {
  name: string;
  fullName: string;
  ownerBotId: string | null;
  concurrency: number;
  stageModes: Record<string, StageMode>;
  specRequiredLabels: string[];
  humanReviewPaths: string[];
  defaultBranch: string;
}

/** Who the audit log says changed a repository from `config/repos.yaml`. */
export const SEED_ACTOR = 'openadlc seed';

/**
 * A repository as `config/repos.yaml` lists it. `name`, `fullName` and the
 * owner are always written; a setting left out of the file is undefined here.
 */
export interface SeedRepoInput {
  name: string;
  fullName: string;
  ownerBotId: string | null;
  concurrency?: number;
  stageModes?: Partial<Record<string, StageMode>>;
  specRequiredLabels?: readonly string[];
  humanReviewPaths?: readonly string[];
  defaultBranch?: string;
}

/** A value as JSON with its keys in order, so two stage maps written in different orders compare equal. */
function canonical(value: unknown): string {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * A repository as `config/repos.yaml` describes it, at every `openadlc up`.
 *
 * A setting the file writes wins; one it leaves out keeps the row's value — a
 * person's choice on the console's repository page, or the default the row
 * was made with — as `maxTasks` does in bots.yaml. Every setting used to be
 * written each time, with the schema's defaults for those left out, so a
 * stage set to `untouched` in the console went back to `autonomous` at the
 * next start, and nothing said so. A stage map in the file is merged into the
 * row's, one stage at a time. Each change to a row already here is audited,
 * with the seed as actor.
 *
 * A row found by name whose full name is another's is refused with
 * `RepoNameTaken`: the upsert by name alone rewrote `janedoe/api`, with its
 * issues and tasks, into `acme/api`.
 *
 * Its colour is given once, when the row is new, and a removal made in the
 * console stands: seeding again is not somebody asking to work there again.
 */
export async function upsertRepo(input: SeedRepoInput): Promise<RepoRecord> {
  const found = await queryOne<RepoRow>(`${SELECT} where name = $1`, [input.name]);
  if (!found) {
    const color = nextRepoColor(await colorsInUse());
    const row = await queryOne<RepoRow>(
      `insert into repos (name, full_name, owner_bot_id, concurrency, stage_modes, spec_required_labels, human_review_paths, default_branch, color)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       returning ${COLUMNS}`,
      [
        input.name,
        input.fullName,
        input.ownerBotId,
        input.concurrency ?? REPO_DEFAULTS.concurrency,
        JSON.stringify({ ...REPO_DEFAULTS.stageModes, ...input.stageModes }),
        [...(input.specRequiredLabels ?? REPO_DEFAULTS.specRequiredLabels)],
        [...(input.humanReviewPaths ?? REPO_DEFAULTS.humanReviewPaths)],
        input.defaultBranch ?? REPO_DEFAULTS.defaultBranch,
        color,
      ],
    );
    if (!row) throw new Error(`failed to upsert repo ${input.name}`);
    return toRepo(row);
  }

  const existing = toRepo(found);
  if (existing.fullName.toLowerCase() !== input.fullName.toLowerCase()) throw new RepoNameTaken(input.fullName, existing);

  const stageModes = input.stageModes ? { ...found.stage_modes, ...input.stageModes } : found.stage_modes;
  const next = {
    fullName: input.fullName,
    ownerBotId: input.ownerBotId,
    concurrency: input.concurrency ?? existing.concurrency,
    stageModes: normaliseStageModes(stageModes),
    specRequiredLabels: input.specRequiredLabels ? [...input.specRequiredLabels] : existing.specRequiredLabels,
    humanReviewPaths: input.humanReviewPaths ? [...input.humanReviewPaths] : existing.humanReviewPaths,
    defaultBranch: input.defaultBranch ?? existing.defaultBranch,
  };
  const from: Record<string, unknown> = {};
  const to: Record<string, unknown> = {};
  for (const field of Object.keys(next) as (keyof typeof next)[]) {
    if (canonical(existing[field]) === canonical(next[field])) continue;
    from[field] = existing[field];
    to[field] = next[field];
  }
  if (Object.keys(to).length === 0) return existing;

  const row = await queryOne<RepoRow>(
    `update repos set
       full_name = $2,
       owner_bot_id = $3,
       concurrency = $4,
       stage_modes = $5,
       spec_required_labels = $6,
       human_review_paths = $7,
       default_branch = $8,
       updated_at = now()
     where id = $1
     returning ${COLUMNS}`,
    [
      found.id,
      next.fullName,
      next.ownerBotId,
      next.concurrency,
      JSON.stringify(stageModes),
      next.specRequiredLabels,
      next.humanReviewPaths,
      next.defaultBranch,
    ],
  );
  if (!row) throw new Error(`failed to upsert repo ${input.name}`);
  await audit({
    actor: SEED_ACTOR,
    action: 'repo.seeded',
    target: next.fullName,
    payload: { fields: Object.keys(to), from, to, source: 'config/repos.yaml' },
  });
  return toRepo(row);
}

/**
 * Another repository already goes by this one's name.
 *
 * OpenADLC names a repository by its name alone — `api#12` on a card, in a
 * branch, in every thread — so `acme/api` cannot be added beside `janedoe/api`.
 * Adding it used to overwrite the first one's row, owner and all.
 */
export class RepoNameTaken extends Error {
  constructor(
    readonly wanted: string,
    readonly existing: RepoRecord,
  ) {
    super(
      `OpenADLC already has a repository called ${existing.name} (${existing.fullName}), and names each repository by its name alone, so ${wanted} cannot be added beside it`,
    );
    this.name = 'RepoNameTaken';
  }
}

export type AddOutcome = 'added' | 'restored' | 'already';

/**
 * Starts working in a repository: the walkthrough's step and settings' "Add a
 * repository" both come here.
 *
 * A new one gets the defaults in `input` and the next colour. One already here
 * keeps its settings and its colour — adding it twice is not a way to reset
 * them — and one that was removed comes back with its settings, and with its
 * colour unless another repository was given that colour meanwhile. Either way
 * it is owned by `input.ownerBotId` only when nothing owns it yet:
 * `config/repos.yaml` may have named another bot.
 */
export async function addRepo(
  input: Omit<RepoInput, 'defaultBranch'> & {
    /** GitHub's default branch, or null when GitHub could not be asked: a new row gets `main`, one already here keeps its own. */
    defaultBranch: string | null;
    /** GitHub's id of the repository, when GitHub said it: a row holding it is this repository, whatever its stored name. */
    githubId?: string | null;
  },
): Promise<{ repo: RepoRecord; outcome: AddOutcome }> {
  // A repository GitHub moved is the row that holds its id, now under its new
  // name. Added again, it is followed and brought back, never refused as a
  // namesake of itself.
  if (input.githubId) {
    const holder = await queryOne<RepoRow>(`${SELECT} where github_id = $1`, [input.githubId]);
    if (holder) {
      if (holder.full_name !== input.fullName) {
        await moveRepo({ repoId: holder.id, fullName: input.fullName, githubId: input.githubId, source: 'add' });
      }
      return restore(holder.id, holder, input);
    }
  }

  const known = await queryOne<RepoRow>(`${SELECT} where lower(full_name) = lower($1)`, [input.fullName]);
  if (known) {
    // The name is the one stored, but GitHub says it is another repository:
    // the one the row was for moved away, and somebody else took its name.
    if (input.githubId && known.github_id && known.github_id !== input.githubId) throw new RepoNameTaken(input.fullName, toRepo(known));
    if (input.githubId && !known.github_id) await setGithubId(known.id, input.githubId);
    return restore(known.id, known, input);
  }

  const namesake = await queryOne<RepoRow>(`${SELECT} where lower(name) = lower($1)`, [input.name]);
  if (namesake) throw new RepoNameTaken(input.fullName, toRepo(namesake));

  const color = nextRepoColor(await colorsInUse());
  const row = await queryOne<RepoRow>(
    `insert into repos (name, full_name, owner_bot_id, concurrency, stage_modes, spec_required_labels, human_review_paths, default_branch, color, github_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     returning ${COLUMNS}`,
    [
      input.name,
      input.fullName,
      input.ownerBotId,
      input.concurrency,
      JSON.stringify(input.stageModes),
      input.specRequiredLabels,
      input.humanReviewPaths,
      input.defaultBranch ?? 'main',
      color,
      input.githubId ?? null,
    ],
  );
  if (!row) throw new Error(`failed to add repo ${input.fullName}`);
  return { repo: toRepo(row), outcome: 'added' };
}

/** A row already here, brought back as `addRepo` says: its settings kept, and its colour unless another took it meanwhile. */
async function restore(
  repoId: string,
  known: Pick<RepoRow, 'color' | 'removed_at'>,
  input: { fullName: string; ownerBotId: string | null; defaultBranch: string | null },
): Promise<{ repo: RepoRecord; outcome: AddOutcome }> {
  // Told apart from the repositories it joins, rather than remembered: a
  // colour it gave back when it was removed may be somebody else's now.
  const inUse = known.removed_at ? await colorsInUse() : [];
  const color = inUse.includes(known.color) ? nextRepoColor(inUse) : known.color;
  // Its default branch is GitHub's, which may have been renamed since; the
  // rest of its settings are its own.
  const row = await queryOne<RepoRow>(
    `update repos set
       removed_at = null,
       owner_bot_id = coalesce(owner_bot_id, $2),
       color = $3,
       default_branch = coalesce($4, default_branch),
       updated_at = now()
     where id = $1
     returning ${COLUMNS}`,
    [repoId, input.ownerBotId, color, input.defaultBranch],
  );
  if (!row) throw new Error(`failed to add repo ${input.fullName}`);
  return { repo: toRepo(row), outcome: known.removed_at ? 'restored' : 'already' };
}

/**
 * Marks a repository as one OpenADLC no longer works in. Nothing is deleted: its
 * issues, tasks, threads and costs stay as history. Null when there is no such
 * repository; one already removed keeps when it was, so running a removal
 * again, to finish what it could not do the first time, finds it.
 *
 * This is only the mark. Ending the work still going there and taking the
 * crew's access away is the bridge's (`repo-removal.ts`).
 */
export async function removeRepo(name: string): Promise<RepoRecord | null> {
  const row = await queryOne<RepoRow>(
    `update repos set
       removed_at = coalesce(removed_at, now()),
       updated_at = now()
     where name = $1 or full_name = $1
     returning ${COLUMNS}`,
    [name],
  );
  return row ? toRepo(row) : null;
}

/**
 * Settings of a repository OpenADLC works in; null for one it does not,
 * removed or never added. The stages given are merged into the stored ones:
 * the console sends the one stage a person changed, and a map it sent whole
 * was built from what its tab last read, which put back a stage another tab
 * or another admin had changed since.
 */
export async function updateRepoSettings(
  name: string,
  patch: { concurrency?: number; stageModes?: Record<string, StageMode>; color?: RepoColor; defaultBranch?: string },
): Promise<RepoRecord | null> {
  const row = await queryOne<RepoRow>(
    `update repos set
       concurrency = coalesce($2, concurrency),
       stage_modes = coalesce(stage_modes, '{}'::jsonb) || coalesce($3::jsonb, '{}'::jsonb),
       color = coalesce($4, color),
       default_branch = coalesce($5, default_branch),
       updated_at = now()
     where name = $1 and ${ACTIVE}
     returning ${COLUMNS}`,
    [name, patch.concurrency ?? null, patch.stageModes ? JSON.stringify(patch.stageModes) : null, patch.color ?? null, patch.defaultBranch ?? null],
  );
  return row ? toRepo(row) : null;
}

/**
 * Stores the default branch GitHub reports for a repository OpenADLC works
 * in; the reconcile's correction. Null when there is no such repository.
 */
export async function setDefaultBranch(fullName: string, branch: string): Promise<RepoRecord | null> {
  const row = await queryOne<RepoRow>(
    `update repos set
       default_branch = $2,
       updated_at = now()
     where lower(full_name) = lower($1) and ${ACTIVE}
     returning ${COLUMNS}`,
    [fullName, branch],
  );
  return row ? toRepo(row) : null;
}

/** What GitHub's plan refused on a repository, and the state it refused it under. */
export interface PlanLimits {
  limits: { name: string; detail: string }[];
  private: boolean;
  rulesetsRefused: boolean;
  recordedAt: string;
}

export async function getPlanLimits(repoFullName: string): Promise<PlanLimits | null> {
  const row = await queryOne<{ limits: { name: string; detail: string }[]; private: boolean; rulesets_refused: boolean; recorded_at: Date }>(
    'select limits, private, rulesets_refused, recorded_at from repo_plan_limits where repo_full_name = $1',
    [repoFullName],
  );
  return row
    ? { limits: row.limits, private: row.private, rulesetsRefused: row.rulesets_refused, recordedAt: row.recorded_at.toISOString() }
    : null;
}

/** Records what the plan refused, replacing what was there; nothing refused clears it. */
export async function setPlanLimits(
  repoFullName: string,
  input: { limits: { name: string; detail: string }[]; private: boolean; rulesetsRefused: boolean },
): Promise<void> {
  if (input.limits.length === 0) {
    await clearPlanLimits(repoFullName);
    return;
  }
  await query(
    `insert into repo_plan_limits (repo_full_name, limits, private, rulesets_refused)
     values ($1, $2, $3, $4)
     on conflict (repo_full_name) do update set
       limits = excluded.limits, private = excluded.private,
       rulesets_refused = excluded.rulesets_refused, recorded_at = now()`,
    [repoFullName, JSON.stringify(input.limits), input.private, input.rulesetsRefused],
  );
}

/** Forgets what the plan refused, so the next apply asks GitHub again. True when there was something. */
export async function clearPlanLimits(repoFullName: string): Promise<boolean> {
  const rows = await query<{ repo_full_name: string }>(
    'delete from repo_plan_limits where repo_full_name = $1 returning repo_full_name',
    [repoFullName],
  );
  return rows.length > 0;
}

/**
 * How a repository ships when it says so here rather than in its own
 * `.github/openadlc.yml`, and where its testing environment is served; see
 * `migrations/0033_repo_delivery.sql`. Null is "not said here".
 */
export interface RepoDelivery {
  /** As stored; the bridge checks it against `deliveryRulesSchema` before it trusts it. */
  deliveryRules: unknown | null;
  testingUrl: string | null;
}

export async function getDelivery(repoId: string): Promise<RepoDelivery> {
  const row = await queryOne<{ delivery_rules: unknown | null; testing_url: string | null }>(
    'select delivery_rules, testing_url from repos where id = $1',
    [repoId],
  );
  return { deliveryRules: row?.delivery_rules ?? null, testingUrl: row?.testing_url ?? null };
}

/** Writes what is given; a field left out keeps what it had, and null clears it. */
export async function setDelivery(repoId: string, input: { deliveryRules?: unknown | null; testingUrl?: string | null }): Promise<void> {
  if (input.deliveryRules !== undefined) {
    await query('update repos set delivery_rules = $2, updated_at = now() where id = $1', [
      repoId,
      input.deliveryRules === null ? null : JSON.stringify(input.deliveryRules),
    ]);
  }
  if (input.testingUrl !== undefined) {
    await query('update repos set testing_url = $2, updated_at = now() where id = $1', [repoId, input.testingUrl]);
  }
}

/**
 * The Postgres servers a person gave the repository's tasks, as its row holds
 * them (`migrations/0152_repo_task_postgres.sql`); null for none. Read as
 * stored: whoever acts on it checks it with `parseTaskPostgres` first, as
 * hostd does at every task start.
 */
export async function getTaskPostgres(repoId: string): Promise<unknown | null> {
  const row = await queryOne<{ task_postgres: unknown | null }>('select task_postgres from repos where id = $1', [repoId]);
  return row?.task_postgres ?? null;
}

/**
 * Replaces them, all of them; null takes them away. Only the bridge's admin
 * route writes it (`task-postgres-routes.ts`), after `parseTaskPostgres`, so
 * what a person typed is what is kept.
 */
export async function setTaskPostgres(repoId: string, setting: unknown | null): Promise<void> {
  await query('update repos set task_postgres = $2, updated_at = now() where id = $1', [repoId, setting === null ? null : JSON.stringify(setting)]);
}

/**
 * A repository's host check: the command hostd runs on the install's own
 * machine as its own account, how long it may run, and whether the merge
 * waits on its pass (`migrations/0168_host_check_runs.sql`). Null for none.
 */
export interface HostCheckSetting {
  command: string;
  timeoutMinutes: number;
  required: boolean;
}

export async function getHostCheck(repoId: string): Promise<HostCheckSetting | null> {
  const row = await queryOne<{ host_check_command: string | null; host_check_timeout_minutes: number; host_check_required: boolean }>(
    'select host_check_command, host_check_timeout_minutes, host_check_required from repos where id = $1',
    [repoId],
  );
  if (!row?.host_check_command) return null;
  return { command: row.host_check_command, timeoutMinutes: row.host_check_timeout_minutes, required: row.host_check_required };
}

/**
 * Replaces it; null takes it away. Only the bridge's admin route writes it
 * (`PATCH /v1/repos/:name`), after checking it: the command must come from an
 * admin, never from a file a pull request can change.
 */
export async function setHostCheck(repoId: string, setting: HostCheckSetting | null): Promise<void> {
  if (setting === null) {
    await query('update repos set host_check_command = null, updated_at = now() where id = $1', [repoId]);
    return;
  }
  await query(
    'update repos set host_check_command = $2, host_check_timeout_minutes = $3, host_check_required = $4, updated_at = now() where id = $1',
    [repoId, setting.command, setting.timeoutMinutes, setting.required],
  );
}

/** Whether any repository OpenADLC works in has a host check: the health check asks nothing of the machine otherwise. */
export async function anyHostCheck(): Promise<boolean> {
  const row = await queryOne<{ any: boolean }>(`select exists (select 1 from repos where host_check_command is not null and ${ACTIVE}) as any`);
  return Boolean(row?.any);
}

/**
 * A repository's release recipe: the command hostd runs as the release
 * account, the file it leaves, where the version is read at the pinned
 * commit, where the release is published, and how long it may run
 * (`migrations/0169_release_runs.sql`, docs/adr/0070). Null for none.
 */
export interface ReleaseSetting {
  command: string;
  /** The file the command leaves, relative to the working folder. */
  artifact: string;
  versionFile: string;
  versionKey: string | null;
  /** `owner/name` the release is published to; null is this repository. */
  releaseRepo: string | null;
  timeoutMinutes: number;
  /**
   * The name of the signed manifest asset that shipped clients fetch
   * (`migrations/0170_release_publish.sql`, docs/adr/0071). Null is
   * `manifest.json` (`DEFAULT_MANIFEST_ASSET`).
   */
  manifestAsset: string | null;
}

/** The manifest asset's name when the repository row names none. */
export const DEFAULT_MANIFEST_ASSET = 'manifest.json';

export async function getRelease(repoId: string): Promise<ReleaseSetting | null> {
  const row = await queryOne<{
    release_command: string | null;
    release_artifact: string | null;
    release_version_file: string | null;
    release_version_key: string | null;
    release_repo: string | null;
    release_timeout_minutes: number;
    release_manifest_asset?: string | null;
  }>(
    'select release_command, release_artifact, release_version_file, release_version_key, release_repo, release_timeout_minutes, release_manifest_asset from repos where id = $1',
    [repoId],
  );
  if (!row?.release_command || !row.release_artifact || !row.release_version_file) return null;
  return {
    command: row.release_command,
    artifact: row.release_artifact,
    versionFile: row.release_version_file,
    versionKey: row.release_version_key,
    releaseRepo: row.release_repo,
    timeoutMinutes: row.release_timeout_minutes,
    manifestAsset: row.release_manifest_asset ?? null,
  };
}

/**
 * Replaces it; null takes it away. Only the bridge's admin route writes it
 * (`PATCH /v1/repos/:name`), after `releaseSettingFrom`: what runs as the
 * release account comes from an admin, never a file a pull request can change.
 */
export async function setRelease(repoId: string, setting: ReleaseSetting | null): Promise<void> {
  if (setting === null) {
    await query('update repos set release_command = null, updated_at = now() where id = $1', [repoId]);
    return;
  }
  await query(
    `update repos set release_command = $2, release_artifact = $3, release_version_file = $4, release_version_key = $5,
       release_repo = $6, release_timeout_minutes = $7, release_manifest_asset = $8, updated_at = now() where id = $1`,
    [repoId, setting.command, setting.artifact, setting.versionFile, setting.versionKey, setting.releaseRepo, setting.timeoutMinutes, setting.manifestAsset],
  );
}

/**
 * Every repository OpenADLC works in that is set to release, by name, with
 * where it publishes: the `release-tag-rules` card checks the source and the
 * release repository of each (docs/adr/0071).
 */
export async function releasing(): Promise<{ id: string; fullName: string; releaseRepo: string | null }[]> {
  const rows = await query<{ id: string; full_name: string; release_repo: string | null }>(
    `select id, full_name, release_repo from repos where release_command is not null and ${ACTIVE} order by full_name`,
  );
  return rows.map((row) => ({ id: row.id, fullName: row.full_name, releaseRepo: row.release_repo }));
}

/**
 * The full name of a repository OpenADLC works in that is set to release, the
 * first by name, or null for none: the `release-account` card asks for an
 * account only then, and names it.
 */
export async function anyRelease(): Promise<string | null> {
  const row = await queryOne<{ full_name: string }>(`select full_name from repos where release_command is not null and ${ACTIVE} order by full_name limit 1`);
  return row?.full_name ?? null;
}

/**
 * How a repository's production ships, as recorded when it was set up; see
 * `migrations/0047_repo_production_choice.sql`. `approval` is null while
 * nobody has been asked. It fills what the delivery rules leave out.
 */
export interface ProductionChoice {
  approval: 'reviewers' | 'auto' | null;
  soakMinutes: number | null;
  /** Who approves, by GitHub login, when `approval` is `reviewers`. */
  reviewers: string[];
}

export async function getProductionChoice(repoId: string): Promise<ProductionChoice> {
  const row = await queryOne<{ production_approval: string | null; production_soak_minutes: number | null; production_reviewers: string[] | null }>(
    'select production_approval, production_soak_minutes, production_reviewers from repos where id = $1',
    [repoId],
  );
  const approval = row?.production_approval === 'reviewers' || row?.production_approval === 'auto' ? row.production_approval : null;
  return { approval, soakMinutes: row?.production_soak_minutes ?? null, reviewers: row?.production_reviewers ?? [] };
}

/** Records the choice, all of it: what is not given is cleared, not kept. */
export async function setProductionChoice(
  repoId: string,
  choice: { approval: 'reviewers' | 'auto'; soakMinutes: number; reviewers: readonly string[] },
): Promise<void> {
  await query(
    `update repos set production_approval = $2, production_soak_minutes = $3, production_reviewers = $4, updated_at = now() where id = $1`,
    [repoId, choice.approval, choice.soakMinutes, [...choice.reviewers]],
  );
}
