import { setupDb, teardownDb, clearDb, signup, queued } from './helpers.js';
import { Website } from '../src/models/Website.js';
import { AuditRun } from '../src/models/AuditRun.js';
import { User } from '../src/models/User.js';
import {
  scheduleDueRuns,
  executeAudit,
  executeAi,
  setAuditImplementation,
  recoverStuckRuns,
  computeNextRunAt,
  MAX_AUDIT_ATTEMPTS,
} from '../src/services/run.service.js';
import { AuditError } from '../src/services/audit/errors.js';
import { setSuggestionProvider } from '../src/services/ai/index.js';

const fakeReport = (score = 77) => ({
  version: 1,
  url: 'https://example.com/',
  finalUrl: 'https://example.com/',
  overallScore: score,
  grade: 'C',
  categories: { seo: { score: 70 }, performance: { score: 80 }, accessibility: { score: 75 }, technical: { score: 90 } },
  issues: [
    { category: 'seo', severity: 'high', title: 'Missing meta description', found: '(missing)' },
    { category: 'performance', severity: 'medium', title: 'No compression', found: 'none' },
  ],
  pages: [{ url: 'https://example.com/', status: 200, title: 'Example', structuredDataTypes: [] }],
  robots: { found: true },
  sitemap: { found: false },
  psi: { status: 'skipped' },
});

beforeAll(setupDb);
afterAll(teardownDb);
beforeEach(async () => {
  await clearDb();
  setAuditImplementation(async () => fakeReport());
  setSuggestionProvider(null);
});

async function makeSite(plan = 'pro', overrides = {}) {
  const { user } = await signup(`${plan}${Math.random()}@example.com`, 'Passw0rd!', plan);
  return Website.create({
    userId: user.id,
    url: 'https://example.com/',
    host: `example${Math.random()}.com`,
    intervalMin: 60,
    status: 'active',
    nextRunAt: new Date(Date.now() - 1000),
    ...overrides,
  });
}

describe('scheduler', () => {
  it('creates exactly one run per slot even if the tick runs twice (idempotent)', async () => {
    const site = await makeSite();
    const slot = site.nextRunAt;
    const now = new Date();
    const a = await scheduleDueRuns(now);
    // Simulate a crash before nextRunAt was advanced: reset it and tick again.
    await Website.updateOne({ _id: site._id }, { $set: { nextRunAt: slot } });
    const b = await scheduleDueRuns(now);
    expect(a.created).toBe(1);
    expect(b.created).toBe(0);
    expect(await AuditRun.countDocuments({ websiteId: site._id })).toBe(1);
    expect(queued.filter((j) => j.name === 'audit-website')).toHaveLength(1);
    const updated = await Website.findById(site._id);
    expect(updated.nextRunAt.getTime()).toBeGreaterThan(now.getTime());
  });

  it('skips paused sites and gives Business runs high priority', async () => {
    await makeSite('pro', { status: 'paused', pausedReason: 'user' });
    await makeSite('business', { intervalMin: 15 });
    const r = await scheduleDueRuns();
    expect(r.created).toBe(1);
    expect(queued[0].opts.priority).toBe('high');
  });

  it('does not backfill missed slots after downtime', () => {
    const now = new Date('2026-01-01T12:00:00Z');
    const next = computeNextRunAt(new Date('2026-01-01T00:00:00Z'), 60, now);
    expect(next.toISOString()).toBe('2026-01-01T13:00:00.000Z');
  });
});

describe('audit job', () => {
  it('a run is processed once: duplicate jobs for the same run are no-ops', async () => {
    const site = await makeSite();
    await scheduleDueRuns();
    const run = await AuditRun.findOne({ websiteId: site._id });
    const [r1, r2] = await Promise.all([executeAudit(run._id), executeAudit(run._id)]);
    expect([r1.skipped, r2.skipped].filter(Boolean)).toHaveLength(1);
    const again = await executeAudit(run._id);
    expect(again.skipped).toBe(true);
    const saved = await AuditRun.findById(run._id);
    expect(saved.status).toBe('succeeded');
    expect(saved.score).toBe(77);
    expect(saved.attempts).toBe(1);
    expect(saved.aiStatus).toBe('pending');
    expect((await Website.findById(site._id)).lastScore).toBe(77);
  });

  it('retries transient failures with backoff, then fails with a reason', async () => {
    const site = await makeSite();
    await scheduleDueRuns();
    const run = await AuditRun.findOne({ websiteId: site._id });
    setAuditImplementation(async () => {
      throw new AuditError('Homepage: timed out', { permanent: false });
    });
    const first = await executeAudit(run._id);
    expect(first.status).toBe('retrying');
    let doc = await AuditRun.findById(run._id);
    expect(doc.status).toBe('queued');
    expect(doc.nextRetryAt.getTime()).toBeGreaterThan(Date.now());
    // Before the backoff elapses the run cannot be claimed
    expect((await executeAudit(run._id)).skipped).toBe(true);

    for (let i = 1; i < MAX_AUDIT_ATTEMPTS; i += 1) {
      await executeAudit(run._id, new Date(Date.now() + 60 * 60 * 1000));
    }
    doc = await AuditRun.findById(run._id);
    expect(doc.status).toBe('failed');
    expect(doc.attempts).toBe(MAX_AUDIT_ATTEMPTS);
    expect(doc.error).toMatch(/timed out/);
  });

  it('permanent failures (site blocks crawler) fail immediately without crashing', async () => {
    const site = await makeSite();
    await scheduleDueRuns();
    const run = await AuditRun.findOne({ websiteId: site._id });
    setAuditImplementation(async () => {
      throw new AuditError('Homepage returned HTTP 403: the site blocks our crawler', { permanent: true });
    });
    const r = await executeAudit(run._id);
    expect(r.status).toBe('failed');
    expect((await AuditRun.findById(run._id)).attempts).toBe(1);
  });

  it('a crashed worker (expired lease) is recovered and re-run', async () => {
    const site = await makeSite();
    await scheduleDueRuns();
    const run = await AuditRun.findOne({ websiteId: site._id });
    await AuditRun.updateOne({ _id: run._id }, { $set: { status: 'running', lockedUntil: new Date(Date.now() - 1000), attempts: 1 } });
    queued.length = 0;
    const rec = await recoverStuckRuns();
    expect(rec.audits).toBe(1);
    const r = await executeAudit(run._id);
    expect(r.status).toBe('succeeded');
    expect(await AuditRun.countDocuments({ websiteId: site._id })).toBe(1);
  });

  it('Free plan gets the report but no AI step', async () => {
    const site = await makeSite('free', { intervalMin: 1440 });
    await scheduleDueRuns();
    const run = await AuditRun.findOne({ websiteId: site._id });
    await executeAudit(run._id);
    expect((await AuditRun.findById(run._id)).aiStatus).toBe('not_applicable');
    expect(queued.some((j) => j.name === 'ai-suggest')).toBe(false);
  });
});

describe('AI step', () => {
  async function succeededRun() {
    const site = await makeSite();
    await scheduleDueRuns();
    const run = await AuditRun.findOne({ websiteId: site._id });
    await executeAudit(run._id);
    return run;
  }

  it('stores suggestions generated from the report', async () => {
    const run = await succeededRun();
    let seen;
    setSuggestionProvider({
      name: 'test',
      model: 'x',
      suggest: async (compact) => {
        seen = compact;
        return { summary: 'ok', suggestions: [{ category: 'seo', priority: 'high', title: 'Add meta description', detail: 'd', impact: 'i' }] };
      },
    });
    const r = await executeAi(run._id);
    expect(r.status).toBe('succeeded');
    expect(seen.overallScore).toBe(77);
    expect(JSON.stringify(seen)).not.toMatch(/<html/i);
    const doc = await AuditRun.findById(run._id);
    expect(doc.aiStatus).toBe('succeeded');
    expect(doc.suggestions[0].title).toBe('Add meta description');
    expect((await executeAi(run._id)).skipped).toBe(true);
  });

  it('retries on rate limits (429) and fails permanently on config errors', async () => {
    const run = await succeededRun();
    setSuggestionProvider({ name: 't', model: 'x', suggest: () => Promise.reject(Object.assign(new Error('429 rate limited'), { status: 429 })) });
    expect((await executeAi(run._id)).status).toBe('retrying');
    expect((await AuditRun.findById(run._id)).aiStatus).toBe('pending');

    setSuggestionProvider({ name: 't', model: 'x', suggest: () => Promise.reject(Object.assign(new Error('bad key'), { permanent: true })) });
    expect((await executeAi(run._id)).status).toBe('failed');
    expect((await AuditRun.findById(run._id)).aiStatus).toBe('failed');
  });

  it('downgraded user owning a run still respects plan at execution', async () => {
    const run = await succeededRun();
    await User.updateOne({ _id: run.userId }, { $set: { plan: 'free' } });
    // Already pending AI for a run created while on Pro is still allowed to complete.
    expect((await executeAi(run._id)).status).toBe('succeeded');
  });
});
