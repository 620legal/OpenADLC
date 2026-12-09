import { describe, expect, it, vi } from 'vitest';
import { reviewRulesSchema } from '@openadlc/shared';
import { Router } from './router.js';
import {
  NOT_A_PERSON,
  isConsolePerson,
  localCallers,
  onUsersList,
  readReviewSeatSwitches,
  registerReviewSeatRoutes,
  reviewSeatSwitchesFrom,
  reviewSeatViewOf,
  seatsNotAsked,
  setReviewSeat,
  withoutSwitchedOff,
  type ReviewSeatStore,
} from './review-seat-switch.js';

vi.mock('@openadlc/db', () => ({
  settings: { getSetting: vi.fn(async () => null), setSetting: vi.fn(async () => undefined) },
  users: { normalizeEmail: (email: string) => email.trim().replace(/^accounts\.google\.com:/i, '').replace(/^user:/i, '').trim().toLowerCase() },
  withAdvisoryLock: vi.fn(async (_key: string, fn: () => Promise<unknown>) => fn()),
}));

/** A store in memory, whose reads and writes take `delayMs`, with a lock that queues as the advisory lock does. */
function memory(initial: string | null = null, delayMs = 0): ReviewSeatStore & { value: string | null; writes: number } {
  const wait = () => new Promise((resolve) => setTimeout(resolve, delayMs));
  let tail: Promise<unknown> = Promise.resolve();
  const store = {
    value: initial,
    writes: 0,
    read: async () => (await wait(), store.value),
    write: async (value: string) => {
      await wait();
      store.value = value;
      store.writes += 1;
    },
    exclusive: <T>(_key: string, fn: () => Promise<T>): Promise<T> => {
      const run = tail.then(fn, fn);
      tail = run.catch(() => undefined);
      return run;
    },
  };
  return store;
}

// This repository's review.yaml, with a blocking seat beside it.
const reviewers = reviewRulesSchema.parse({
  reviewers: [
    { seat: 'lead-reviewer', lens: 'lead', lead: true },
    { seat: 'second-reviewer', lens: 'second' },
    { seat: 'security-reviewer', lens: 'security', trigger: { labels: ['touches:security'], samplePercent: 10 } },
    { seat: 'sre', lens: 'workflows', trigger: { paths: ['.github/workflows/'] } },
    { seat: 'qa-reviewer', lens: 'qa', blocking: true },
  ],
}).reviewers;

async function call(router: Router, method: 'PATCH', path: string, body?: unknown, identity?: string) {
  const { createServer } = await import('node:http');
  const server = createServer((request, response) => void router.handle(request, response));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(identity ? { 'x-openadlc-identity': identity } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('reading the review seats switched off', () => {
  it('reads every seat on from nothing, a value that is not JSON, or one that is not an object', async () => {
    expect(reviewSeatSwitchesFrom(null)).toEqual({});
    expect(reviewSeatSwitchesFrom('{not json')).toEqual({});
    expect(reviewSeatSwitchesFrom('["second-reviewer"]')).toEqual({});
    expect(await readReviewSeatSwitches(async () => {
      throw new Error('the database is down');
    })).toEqual({});
  });

  it('takes only `off: true` as off, so a value that is not quite right asks the seat', () => {
    const read = reviewSeatSwitchesFrom(
      JSON.stringify({ 'second-reviewer': { off: 'yes' }, sre: { off: true, by: 'jane@example.com', at: '2026-12-09T10:00:00Z' }, qa: 7 }),
    );
    expect(read['second-reviewer']?.off).toBe(false);
    expect(read.sre).toEqual({ off: true, by: 'jane@example.com', at: '2026-12-09T10:00:00Z' });
    expect(read.qa).toBeUndefined();
  });
});

describe('the seats a round does not ask', () => {
  const on = { off: false, by: 'jane@example.com', at: '2026-12-09T12:00:00.000Z' };
  const off = { off: true, by: 'jane@example.com', at: '2026-12-09T08:00:00.000Z' };

  it('leaves out a seat that is off, whenever the round opened', () => {
    expect([...seatsNotAsked({ sre: off }, null)]).toEqual(['sre']);
    expect([...seatsNotAsked({ sre: off }, '2026-12-01T00:00:00Z')]).toEqual(['sre']);
  });

  it('asks a seat switched back on only from a round opened at or after it was', () => {
    expect([...seatsNotAsked({ 'second-reviewer': on }, '2026-12-09T11:00:00Z')]).toEqual(['second-reviewer']);
    expect([...seatsNotAsked({ 'second-reviewer': on }, '2026-12-09T12:00:00.000Z')]).toEqual([]);
    expect([...seatsNotAsked({ 'second-reviewer': on }, '2026-12-09T13:00:00Z')]).toEqual([]);
    // A round opening now.
    expect([...seatsNotAsked({ 'second-reviewer': on }, null)]).toEqual([]);
  });
});

describe('the crew without a seat switched off', () => {
  const crew = [
    { name: 'tessexampleco', slot: 'lead-reviewer' },
    { name: 'ottoexampleco', slot: 'second-reviewer' },
    { name: 'sre', slot: 'sre' },
    { name: 'builder', slot: 'builder' },
  ];
  const at = '2026-12-09T10:00:00Z';

  it('drops a bot by its seat, whatever its account calls it, and keeps a seat switched back on', () => {
    const left = withoutSwitchedOff(crew, { 'second-reviewer': { off: true, by: 'jane', at }, sre: { off: false, by: 'jane', at } }, reviewers);
    expect(left.map((bot) => bot.name)).toEqual(['tessexampleco', 'sre', 'builder']);
  });

  it('keeps the lead, whatever a value written some other way says', () => {
    const left = withoutSwitchedOff(crew, { 'lead-reviewer': { off: true, by: 'jane', at } }, reviewers);
    expect(left.map((bot) => bot.name)).toContain('tessexampleco');
  });
});

describe('what the crew view says of a bot’s review seat', () => {
  const at = '2026-12-09T10:00:00Z';
  it('makes the second reviewer and the SRE switchable, and says who switched one off', () => {
    const switches = { sre: { off: true, by: 'jane@example.com', at } };
    expect(reviewSeatViewOf({ name: 'ottoexampleco', slot: 'second-reviewer' }, reviewers, switches)).toEqual({
      seat: 'second-reviewer',
      switchable: true,
      off: false,
      by: null,
      at: null,
    });
    expect(reviewSeatViewOf({ name: 'sre', slot: 'sre' }, reviewers, switches)).toEqual({ seat: 'sre', switchable: true, off: true, by: 'jane@example.com', at });
    expect(reviewSeatViewOf({ name: 'tess', slot: 'lead-reviewer' }, reviewers, switches)?.switchable).toBe(false);
    expect(reviewSeatViewOf({ name: 'cipher', slot: 'security-reviewer' }, reviewers, switches)?.switchable).toBe(false);
    expect(reviewSeatViewOf({ name: 'qa', slot: 'qa-reviewer' }, reviewers, switches)?.switchable).toBe(false);
    expect(reviewSeatViewOf({ name: 'builder', slot: 'builder' }, reviewers, switches)).toBeNull();
  });
});

describe('switching a seat', () => {
  it('round-trips off and on, keeping when it came back on', async () => {
    const store = memory();
    const offAt = new Date('2026-12-09T10:00:00Z');
    const onAt = new Date('2026-12-09T11:00:00Z');

    const off = await setReviewSeat('second-reviewer', false, 'jane@example.com', store, offAt);
    expect(off.changed).toBe(true);
    expect(JSON.parse(store.value!)).toEqual({ 'second-reviewer': { off: true, by: 'jane@example.com', at: offAt.toISOString() } });

    const on = await setReviewSeat('second-reviewer', true, 'sam@example.com', store, onAt);
    expect(on).toMatchObject({ changed: true, was: { off: true, by: 'jane@example.com' } });
    expect(reviewSeatSwitchesFrom(store.value)).toEqual({ 'second-reviewer': { off: false, by: 'sam@example.com', at: onAt.toISOString() } });
  });

  it('writes nothing for a seat already as asked', async () => {
    const store = memory();
    expect((await setReviewSeat('sre', true, 'jane@example.com', store)).changed).toBe(false);
    await setReviewSeat('sre', false, 'jane@example.com', store);
    expect((await setReviewSeat('sre', false, 'sam@example.com', store)).changed).toBe(false);
    expect(store.writes).toBe(1);
    expect(reviewSeatSwitchesFrom(store.value).sre?.by).toBe('jane@example.com');
  });

  it('loses neither of two switches made at once', async () => {
    const store = memory(null, 5);
    await Promise.all([setReviewSeat('second-reviewer', false, 'jane', store), setReviewSeat('sre', false, 'sam', store)]);
    expect(Object.keys(reviewSeatSwitchesFrom(store.value)).sort()).toEqual(['second-reviewer', 'sre']);
  });
});

describe('PATCH /v1/review-seats/:seat', () => {
  const people = ['jane@example.com'];
  const setup = () => {
    const store = memory();
    const audit = vi.fn(async () => undefined);
    const router = new Router();
    registerReviewSeatRoutes(router, {
      store,
      audit,
      reviewers: () => reviewers,
      isPerson: (identity) => onUsersList(identity, async () => people.map((email) => ({ email }))),
      now: () => new Date('2026-12-09T10:00:00Z'),
    });
    return { store, audit, router };
  };

  it('switches an advisory seat off and on for a person, and audits each change with who', async () => {
    const { store, audit, router } = setup();

    const off = await call(router, 'PATCH', '/v1/review-seats/second-reviewer', { asked: false }, 'Jane@Example.com');
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ seat: 'second-reviewer', off: true, by: 'Jane@Example.com', changed: true });
    expect(reviewSeatSwitchesFrom(store.value)['second-reviewer']?.off).toBe(true);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ actor: 'Jane@Example.com', action: 'review_seat.off', target: 'second-reviewer' }));

    const again = await call(router, 'PATCH', '/v1/review-seats/second-reviewer', { asked: false }, 'jane@example.com');
    expect(again.body).toMatchObject({ changed: false });
    expect(audit).toHaveBeenCalledTimes(1);

    const on = await call(router, 'PATCH', '/v1/review-seats/second-reviewer', { asked: true }, 'jane@example.com');
    expect(on.body).toMatchObject({ off: false, changed: true });
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'review_seat.on', target: 'second-reviewer' }));
  });

  it.each([
    ['lead-reviewer', /is the lead/],
    ['security-reviewer', /is the security seat/],
    ['qa-reviewer', /marked blocking/],
  ])('refuses to switch %s off, and writes nothing', async (seat, why) => {
    const { store, audit, router } = setup();
    const refused = await call(router, 'PATCH', `/v1/review-seats/${seat}`, { asked: false }, 'jane@example.com');
    expect(refused.status).toBe(400);
    expect(String(refused.body.error)).toMatch(why);
    expect(store.value).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });

  it('names the seats there are for one review.yaml does not', async () => {
    const { router } = setup();
    const unknown = await call(router, 'PATCH', '/v1/review-seats/nobody', { asked: false }, 'jane@example.com');
    expect(unknown.status).toBe(404);
    expect(String(unknown.body.error)).toContain('second-reviewer');
  });

  it.each([
    ['the local operator, with no identity sent', undefined],
    ['the CLI, which names itself $USER', 'zelig'],
    ['an identity not on the users list', 'mallory@example.com'],
  ])('refuses %s', async (_who, identity) => {
    const { store, audit, router } = setup();
    const refused = await call(router, 'PATCH', '/v1/review-seats/second-reviewer', { asked: false }, identity);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe(NOT_A_PERSON);
    expect(store.value).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });

  it('refuses `local operator` even when a local install put it on the users list', async () => {
    expect(await onUsersList('local operator', async () => [{ email: 'local operator' }])).toBe(false);
  });

  describe('on a local install whose first admin is the CLI user', () => {
    // As one real install was: the CLI reached the bridge first, so `Roles`
    // made `zelig` the only admin, and the console still sends `console`.
    const local = (consoleIdentity = 'console') => {
      const store = memory();
      const audit = vi.fn(async () => undefined);
      const router = new Router();
      registerReviewSeatRoutes(router, {
        store,
        audit,
        reviewers: () => reviewers,
        isPerson: (identity) =>
          isConsolePerson(identity, { mode: 'local', list: async () => [{ email: 'zelig' }], consoleIdentity, cliIdentities: ['zelig', 'operator'] }),
      });
      return { store, audit, router };
    };

    it('lets the signed-in console switch a seat, and audits it as the console', async () => {
      const { store, audit, router } = local();
      const off = await call(router, 'PATCH', '/v1/review-seats/second-reviewer', { asked: false }, 'console');
      expect(off.status).toBe(200);
      expect(reviewSeatSwitchesFrom(store.value)['second-reviewer']).toMatchObject({ off: true, by: 'console' });
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({ actor: 'console', action: 'review_seat.off' }));
    });

    it('lets a console that names itself with OPENADLC_IDENTITY through', async () => {
      const { router } = local('jane@example.com');
      expect((await call(router, 'PATCH', '/v1/review-seats/sre', { asked: false }, 'jane@example.com')).status).toBe(200);
    });

    it.each([
      ['the CLI, though its $USER is on the users list', 'zelig'],
      ['the CLI with no $USER', 'operator'],
      ['the local operator, with no identity sent', undefined],
      ['a name neither the console sends nor on the list', 'mallory@example.com'],
    ])('refuses %s', async (_who, identity) => {
      const { store, audit, router } = local();
      const refused = await call(router, 'PATCH', '/v1/review-seats/second-reviewer', { asked: false }, identity);
      expect(refused.status).toBe(403);
      expect(refused.body.error).toBe(NOT_A_PERSON);
      expect(store.value).toBeNull();
      expect(audit).not.toHaveBeenCalled();
    });
  });

  it('decides by the users list alone in the cloud, where IAP names the person', async () => {
    const deps = { mode: 'iap' as const, list: async () => [{ email: 'jane@example.com' }], consoleIdentity: 'console', cliIdentities: ['zelig'] };
    expect(await isConsolePerson('jane@example.com', deps)).toBe(true);
    expect(await isConsolePerson('console', deps)).toBe(false);
  });

  it('reads the console and CLI names from the environment openadlc up gives both', () => {
    expect(localCallers({ USER: 'zelig' })).toEqual({ consoleIdentity: 'console', cliIdentities: ['zelig', 'operator'] });
    expect(localCallers({ OPENADLC_IDENTITY: 'jane@example.com' }).consoleIdentity).toBe('jane@example.com');
  });

  it('refuses a body that does not say on or off', async () => {
    const { router } = setup();
    expect((await call(router, 'PATCH', '/v1/review-seats/sre', { asked: 'no' }, 'jane@example.com')).status).toBe(400);
  });
});
