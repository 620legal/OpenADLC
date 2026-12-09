import { MERGE_IS_SHIPPING, reviewRulesSchema } from '@openadlc/shared';
import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  listBots: vi.fn(async (): Promise<unknown[]> => []),
  /** The review seats a person switched off (`reviewSeatsOff`), as stored. */
  reviewSeatsOff: null as string | null,
}));

vi.mock('@openadlc/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openadlc/db')>();
  return {
    ...actual,
    bots: { ...actual.bots, listBots: db.listBots },
    settings: { ...actual.settings, getSetting: async (key: string) => (key === 'reviewSeatsOff' ? db.reviewSeatsOff : null) },
    repos: {
      ...actual.repos,
      listRepos: async () => [{ id: 'repo-1', name: 'app', fullName: 'exampleco/app', defaultBranch: 'main' }],
      getRepoByName: async () => ({ id: 'repo-1', name: 'app', fullName: 'exampleco/app', defaultBranch: 'main' }),
    },
  };
});

const { defaultChecks } = await import('./index.js');

/** The real checks' wiring, where it decides what an error means. */

function checks(config: Record<string, unknown> = {}) {
  return defaultChecks({
    config: { automationBot: null, ...config } as never,
    actors: {} as never,
    hostd: {} as never,
    webhookSetup: {} as never,
    repoSetup: {} as never,
    delivery: { get: async () => ({ rules: MERGE_IS_SHIPPING }) as never },
  });
}

describe('production-rules', () => {
  it('gives no answer when the crew cannot be read, rather than passing every repository', async () => {
    db.listBots.mockRejectedValueOnce(new Error('connection refused'));
    const check = checks().find((one) => one.id === 'production-rules')!;
    await expect(check.run(new Date())).rejects.toThrow('connection refused');
  });
});

describe('a review seat a person switched off', () => {
  const review = reviewRulesSchema.parse({
    reviewers: [
      { seat: 'lead-reviewer', lens: 'lead', lead: true },
      { seat: 'second-reviewer', lens: 'second' },
    ],
  });
  // Neither seat has an account connected: each is a "connect it" card.
  const crew = [
    { id: 'bot-lead', name: 'lead-reviewer', slot: 'lead-reviewer', role: 'review_lead', githubLogin: null },
    { id: 'bot-second', name: 'second-reviewer', slot: 'second-reviewer', role: 'review_second', githubLogin: null },
  ];

  async function signInRows(reviewSeatsOff: string | null) {
    db.listBots.mockResolvedValue(crew);
    db.reviewSeatsOff = reviewSeatsOff;
    try {
      const check = checks({ review }).find((one) => one.id === 'bot-sign-in')!;
      return (await check.run(new Date())).map((row) => row.subject);
    } finally {
      db.reviewSeatsOff = null;
      db.listBots.mockReset();
      db.listBots.mockResolvedValue([]);
    }
  }

  it('asks no one to connect an account for it, so neither the board nor openadlc doctor does', async () => {
    expect(await signInRows(null)).toEqual(['bot-lead', 'bot-second']);
    expect(await signInRows(JSON.stringify({ 'second-reviewer': { off: true, by: 'jane@example.com', at: '2026-12-09T10:00:00Z' } }))).toEqual(['bot-lead']);
  });

  it('still asks for the lead, whatever a value written some other way says', async () => {
    expect(await signInRows(JSON.stringify({ 'lead-reviewer': { off: true, by: 'jane@example.com', at: '2026-12-09T10:00:00Z' } }))).toEqual(['bot-lead', 'bot-second']);
  });

  it('asks again once it is switched back on', async () => {
    expect(await signInRows(JSON.stringify({ 'second-reviewer': { off: false, by: 'jane@example.com', at: '2026-12-09T10:00:00Z' } }))).toEqual(['bot-lead', 'bot-second']);
  });
});
