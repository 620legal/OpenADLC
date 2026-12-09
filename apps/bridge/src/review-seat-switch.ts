import { settings, users as usersStore, withAdvisoryLock } from '@openadlc/db';
import { switchableReviewSeat, type ReviewerSeat } from '@openadlc/shared';
import { HttpFailure, type Router } from './router.js';

/**
 * An advisory review seat switched off for this install, from its row in
 * Settings → Crew (docs/adr/0106). While it is off, reviewer selection never
 * asks it and the gate never waits on it (`decideReviewers`' `seatsNotAsked`),
 * and nothing asks anyone to connect or sign in its account: the health
 * checks and the walkthrough read the crew without it (`withoutSwitchedOff`).
 *
 * Stored as `reviewSeatsOff`, JSON keyed by the seat as config/review.yaml
 * names it (`second-reviewer`), never by the bot's name: a bot takes its
 * account's handle when one connects, and a key by name would need moving on
 * every rename, as `workPausedSeats` does in `bots.ts`. A setting, not a file
 * edit: an update replaces the checkout, and self-update refuses a modified
 * one. Written only through `setReviewSeat`, which the route calls and
 * audits; `PATCH /v1/install` refuses the key.
 *
 * Only an advisory seat is switched (`switchableReviewSeat`): the route
 * refuses the others, and selection ignores a stored value naming one, so a
 * value written some other way still cannot drop the lead, the security seat
 * or a `blocking` seat.
 */

export interface ReviewSeatSwitch {
  /** True while the seat is off. False once a person switched it back on, at `at`. */
  off: boolean;
  by: string;
  at: string;
}

export const REVIEW_SEATS_OFF_KEY = 'reviewSeatsOff';

/**
 * Every seat's switch, by review.yaml seat. A value that does not read is
 * `{}`, every seat on: a bad value can only ask a seat that should have been
 * skipped, never hide one from review.
 */
export function reviewSeatSwitchesFrom(stored: string | null): Record<string, ReviewSeatSwitch> {
  if (!stored) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: Record<string, ReviewSeatSwitch> = {};
  for (const [seat, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Partial<ReviewSeatSwitch>;
    // Only `true` is off: anything else asks the seat, as having no entry does.
    out[seat] = {
      off: entry.off === true,
      by: typeof entry.by === 'string' ? entry.by : 'someone',
      at: typeof entry.at === 'string' && !Number.isNaN(Date.parse(entry.at)) ? entry.at : new Date(0).toISOString(),
    };
  }
  return out;
}

/**
 * Every seat's switch, read from the database on every decision and never
 * cached, so a bridge that restarts reads what a person last set. A read that
 * fails is every seat on, as a value that does not parse is.
 */
export async function readReviewSeatSwitches(
  read: () => Promise<string | null> = () => settings.getSetting(REVIEW_SEATS_OFF_KEY),
): Promise<Record<string, ReviewSeatSwitch>> {
  try {
    return reviewSeatSwitchesFrom(await read());
  } catch {
    return {};
  }
}

/**
 * The review.yaml seats not to ask in a review round that opened at
 * `roundOpenedAt`: every seat that is off, and every seat switched back on
 * after the round opened. A pull request already in review is not changed
 * by a seat coming back: it is asked from the next round. Given null, a round
 * opening now, only the seats that are off.
 */
export function seatsNotAsked(switches: Readonly<Record<string, ReviewSeatSwitch>>, roundOpenedAt: string | null): Set<string> {
  const opened = roundOpenedAt ? Date.parse(roundOpenedAt) : Number.NaN;
  const out = new Set<string>();
  for (const [seat, entry] of Object.entries(switches)) {
    if (entry.off) out.add(seat);
    else if (!Number.isNaN(opened) && Date.parse(entry.at) > opened) out.add(seat);
  }
  return out;
}

/**
 * The crew without the bots whose review seat is off, for the readers that
 * would ask someone to connect or sign in its account: the health checks and
 * the walkthrough. A bot is matched by its seat (`slot`), or by its name for
 * a review.yaml that names one. Given the reviewers, a stored value naming a
 * seat that cannot be switched leaves it in.
 */
export function withoutSwitchedOff<T extends { name: string; slot: string }>(
  crew: readonly T[],
  switches: Readonly<Record<string, ReviewSeatSwitch>>,
  reviewers?: readonly Pick<ReviewerSeat, 'seat' | 'lead' | 'lens' | 'blocking'>[],
): T[] {
  const off = new Set(
    Object.entries(switches)
      .filter(([seat, entry]) => {
        if (!entry.off) return false;
        if (!reviewers) return true;
        const rule = reviewers.find((one) => one.seat === seat);
        return Boolean(rule && switchableReviewSeat(rule));
      })
      .map(([seat]) => seat),
  );
  if (off.size === 0) return [...crew];
  return crew.filter((bot) => !off.has(bot.slot) && !off.has(bot.name));
}

/** What `GET /v1/bots` says of a bot's review seat, for its row in Settings → Crew; null for a bot that is no reviewer. */
export interface ReviewSeatView {
  seat: string;
  switchable: boolean;
  off: boolean;
  by: string | null;
  at: string | null;
}

export function reviewSeatViewOf(
  bot: { name: string; slot: string },
  reviewers: readonly Pick<ReviewerSeat, 'seat' | 'lead' | 'lens' | 'blocking'>[],
  switches: Readonly<Record<string, ReviewSeatSwitch>>,
): ReviewSeatView | null {
  const rule = reviewers.find((one) => one.seat === bot.slot) ?? reviewers.find((one) => one.seat === bot.name);
  if (!rule) return null;
  const switchable = switchableReviewSeat(rule);
  const entry = switches[rule.seat];
  const off = switchable && entry?.off === true;
  return { seat: rule.seat, switchable, off, by: off ? entry!.by : null, at: off ? entry!.at : null };
}

export interface ReviewSeatStore {
  read(): Promise<string | null>;
  write(value: string, by: string): Promise<void>;
  /** Runs `fn` while no other switch of a seat runs, in any process. */
  exclusive<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

const LIVE: ReviewSeatStore = {
  read: () => settings.getSetting(REVIEW_SEATS_OFF_KEY),
  write: (value, by) => settings.setSetting(REVIEW_SEATS_OFF_KEY, value, by),
  exclusive: (key, fn) => withAdvisoryLock(key, fn),
};

/**
 * Every seat's switch is one value, read, changed and written back whole; two
 * switches at once would each read the same value and the second write lose
 * the first, as `SEAT_PAUSE_LOCK` says of the seat pause.
 */
export const REVIEW_SEAT_SWITCH_LOCK = 'bridge:review-seat-switch';

/**
 * Switches one seat on (`asked`) or off. A seat already as asked is left as
 * it is, with who set it and when, and `changed` says so.
 */
export async function setReviewSeat(
  seat: string,
  asked: boolean,
  by: string,
  store: ReviewSeatStore = LIVE,
  now = new Date(),
): Promise<{ entry: ReviewSeatSwitch | null; was: ReviewSeatSwitch | null; changed: boolean }> {
  return store.exclusive(REVIEW_SEAT_SWITCH_LOCK, async () => {
    const all = reviewSeatSwitchesFrom(await store.read());
    const was = all[seat] ?? null;
    const isOff = was?.off === true;
    if (isOff === !asked) return { entry: was, was, changed: false };
    // A seat switched back on keeps its entry, with the time, so a round
    // opened before it is not changed (`seatsNotAsked`).
    all[seat] = { off: !asked, by, at: now.toISOString() };
    await store.write(JSON.stringify(all), by);
    return { entry: all[seat]!, was, changed: true };
  });
}

/** What the route needs beyond the store, given so a test can see each step. */
export interface ReviewSeatRouteDeps {
  store?: ReviewSeatStore;
  /** config/review.yaml's reviewers, as the bridge reads them now. */
  reviewers(): readonly ReviewerSeat[];
  /** Whether `identity` is a person on the console's users list (`Roles.list`). */
  isPerson(identity: string): Promise<boolean>;
  audit(entry: { actor: string; action: string; target: string; payload?: Record<string, unknown> }): Promise<void>;
  now?: () => Date;
}

export const NOT_A_PERSON = 'a review seat is switched on or off by a person signed in to the console: Settings → Crew';

/** Why a seat cannot be switched off, in the words the route refuses with. */
export function unswitchableReason(rule: Pick<ReviewerSeat, 'seat' | 'lead' | 'lens' | 'blocking'>): string {
  const why = rule.lead
    ? 'is the lead, which decides every review'
    : rule.lens === 'security'
      ? 'is the security seat, whose verdict a change to how CI runs merges on'
      : 'is marked blocking in config/review.yaml, so its approval is needed to merge';
  return `${rule.seat} ${why}; it cannot be switched off`;
}

/**
 * `PATCH /v1/review-seats/:seat` with `{ asked: boolean }`. An admin's
 * (`roles.ts`), and only a person's in the console (`isConsolePerson`):
 * `local operator` and the CLI's `$USER` are refused, so neither a bot, the
 * CLI nor anything GitHub sends reaches it. Every change is audited with
 * who and when.
 */
export function registerReviewSeatRoutes(router: Router, deps: ReviewSeatRouteDeps): void {
  router.patch('/v1/review-seats/:seat', async ({ params, body, identity }) => {
    if (!(await deps.isPerson(identity).catch(() => false))) throw new HttpFailure(403, NOT_A_PERSON);
    const seat = params.seat ?? '';
    const reviewers = deps.reviewers();
    const rule = reviewers.find((one) => one.seat === seat);
    if (!rule) {
      throw new HttpFailure(404, `unknown review seat ${seat}; config/review.yaml names ${reviewers.map((one) => one.seat).join(', ')}`);
    }
    if (!switchableReviewSeat(rule)) throw new HttpFailure(400, unswitchableReason(rule));
    const input = await body<{ asked?: unknown }>().catch(() => ({}) as { asked?: unknown });
    if (typeof input?.asked !== 'boolean') throw new HttpFailure(400, 'give { "asked": true } to switch the seat on, or false to switch it off');
    const asked = input.asked;
    const result = await setReviewSeat(seat, asked, identity, deps.store, deps.now?.() ?? new Date());
    if (result.changed) {
      await deps.audit({
        actor: identity,
        action: asked ? 'review_seat.on' : 'review_seat.off',
        target: seat,
        payload: { was: result.was ? { off: result.was.off, by: result.was.by, at: result.was.at } : null },
      });
    }
    const entry = result.entry;
    return { seat, off: entry?.off === true, by: entry?.by ?? null, at: entry?.at ?? null, changed: result.changed };
  });
}

/**
 * Whether an identity is a person on the console's users list, compared as
 * `Roles` compares it. A local install treats a name it does not know as an
 * admin, so the role alone let `local operator` and the CLI, which names
 * itself `$USER`, through; the list is the people a person added, or the
 * console's own identity that was made the first admin.
 */
export async function onUsersList(identity: string, list: () => Promise<readonly { email: string }[]>): Promise<boolean> {
  const email = usersStore.normalizeEmail(identity);
  if (!email || email === 'local operator') return false;
  return (await list()).some((user) => usersStore.normalizeEmail(user.email) === email);
}

export interface ConsolePersonDeps {
  mode: 'local' | 'iap';
  list: () => Promise<readonly { email: string }[]>;
  /**
   * The name the local console sends: `OPENADLC_IDENTITY`, or `console` when
   * unset (`apps/console/src/lib/identity.ts`). `openadlc up` starts the
   * bridge and the console from the same environment, so the bridge reads the
   * same value.
   */
  consoleIdentity: string;
  /** The names the CLI sends: `$USER`, or `operator` when unset (`apps/cli/src/console-link.ts`). */
  cliIdentities: readonly string[];
}

/** The console identity and CLI names for this process, from the environment `openadlc up` gave it. */
export function localCallers(env: NodeJS.ProcessEnv = process.env): Pick<ConsolePersonDeps, 'consoleIdentity' | 'cliIdentities'> {
  return { consoleIdentity: env.OPENADLC_IDENTITY ?? 'console', cliIdentities: [env.USER ?? 'operator', 'operator'] };
}

/**
 * Whether the caller is a person in the console. In the cloud the identity is
 * IAP's signature, so the users list decides. On a local install the console
 * and the CLI hold the same console secret and differ only by the name they
 * send. Checking the list alone refused the console on every install the CLI
 * reached first: `Roles` made the CLI's `$USER` the first admin, the console
 * sends `console`, and `roleOf` still let it through as a local admin, so
 * every click in Settings → Crew answered 403. It also let the CLI through,
 * because its name was on the list. So, locally, the CLI's name is refused
 * even when it is on the list. The console's own name is accepted: a browser
 * reaches the console's server only with a session cookie that checks. Any
 * other name is accepted only if it is on the list.
 */
export async function isConsolePerson(identity: string, deps: ConsolePersonDeps): Promise<boolean> {
  const email = usersStore.normalizeEmail(identity);
  if (!email || email === 'local operator') return false;
  if (deps.mode === 'local') {
    if (deps.cliIdentities.some((name) => usersStore.normalizeEmail(name) === email)) return false;
    if (usersStore.normalizeEmail(deps.consoleIdentity) === email) return true;
  }
  return onUsersList(identity, deps.list);
}
