import { AuditRun } from '../models/AuditRun.js';
import { Website } from '../models/Website.js';
import { User } from '../models/User.js';
import { getPlan } from '../config/plans.js';
import { enqueue, JOB } from '../jobs/queue.js';
import { auditWebsite as defaultAuditWebsite, compactReport } from './audit/index.js';
import { getSuggestionProvider } from './ai/index.js';
import { sendMail } from './email/mailer.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export const MAX_AUDIT_ATTEMPTS = 3;
export const MAX_AI_ATTEMPTS = 4;
const LEASE_MS = 5 * 60 * 1000; // a run "running" longer than this is considered crashed
const MIN = 60 * 1000;

/** 30s, 2m, 8m ... (exponential, base 4) */
export const auditBackoffMs = (attempt) => 30_000 * 4 ** (attempt - 1);
/** 1m, 2m, 4m ... (rate limits recover slowly) */
export const aiBackoffMs = (attempt) => 60_000 * 2 ** (attempt - 1);

let auditImpl = defaultAuditWebsite;
export function setAuditImplementation(fn) {
  auditImpl = fn || defaultAuditWebsite;
}

export function computeNextRunAt(prev, intervalMin, now = new Date()) {
  const next = new Date((prev ? prev.getTime() : now.getTime()) + intervalMin * MIN);
  // If we were down and the slot is already in the past, don't backfill: schedule from now.
  return next <= now ? new Date(now.getTime() + intervalMin * MIN) : next;
}

const priorityFor = (plan) => getPlan(plan).priority;

/**
 * Scheduler tick (runs every minute as a background job, never in a request handler).
 * For each due website it upserts an AuditRun keyed by `websiteId:slotTime`. The unique
 * slotKey index makes this idempotent: if the tick crashes and runs again, the same slot maps
 * to the same run and no duplicate is created. nextRunAt is advanced with a compare-and-set.
 */
export async function scheduleDueRuns(now = new Date()) {
  const due = await Website.find({ status: 'active', nextRunAt: { $lte: now } })
    .sort({ nextRunAt: 1 })
    .limit(500)
    .lean();
  if (!due.length) return { created: 0, due: 0 };

  const owners = await User.find({ _id: { $in: [...new Set(due.map((w) => String(w.userId)))] } })
    .select('plan disabled')
    .lean();
  const ownerById = new Map(owners.map((u) => [String(u._id), u]));

  let created = 0;
  for (const site of due) {
    const owner = ownerById.get(String(site.userId));
    if (!owner || owner.disabled) {
      await Website.updateOne({ _id: site._id, nextRunAt: site.nextRunAt }, { $set: { nextRunAt: computeNextRunAt(site.nextRunAt, site.intervalMin, now) } });
      continue;
    }
    const slotKey = `${site._id}:${site.nextRunAt.toISOString()}`;
    const res = await AuditRun.updateOne(
      { slotKey },
      { $setOnInsert: { slotKey, websiteId: site._id, userId: site.userId, trigger: 'schedule', status: 'queued' } },
      { upsert: true }
    );
    await Website.updateOne(
      { _id: site._id, nextRunAt: site.nextRunAt },
      { $set: { nextRunAt: computeNextRunAt(site.nextRunAt, site.intervalMin, now) } }
    );
    if (res.upsertedId) {
      created += 1;
      await enqueue(JOB.AUDIT, { runId: String(res.upsertedId) }, { priority: priorityFor(owner.plan) });
    }
  }
  return { created, due: due.length };
}

/**
 * Recovery sweep: re-enqueue runs that were created but whose job was lost (crash between
 * insert and enqueue), runs stuck in "running" past their lease (worker died) and AI steps in
 * the same situation. Safe because executeAudit/executeAi claim atomically.
 */
export async function recoverStuckRuns(now = new Date()) {
  const stale = new Date(now.getTime() - 2 * MIN);
  const runs = await AuditRun.find({
    $or: [
      { status: 'queued', updatedAt: { $lt: stale }, $or: [{ nextRetryAt: null }, { nextRetryAt: { $lt: stale } }] },
      { status: 'running', lockedUntil: { $lt: now } },
    ],
  })
    .limit(100)
    .select('_id userId')
    .lean();
  const aiRuns = await AuditRun.find({
    status: 'succeeded',
    $or: [
      { aiStatus: 'pending', updatedAt: { $lt: new Date(now.getTime() - 10 * MIN) } },
      { aiStatus: 'running', aiLockedUntil: { $lt: now } },
    ],
  })
    .limit(100)
    .select('_id')
    .lean();
  for (const r of runs) await enqueue(JOB.AUDIT, { runId: String(r._id) }, {});
  for (const r of aiRuns) await enqueue(JOB.AI, { runId: String(r._id) }, {});
  return { audits: runs.length, ai: aiRuns.length };
}

/** "Run now" from the dashboard: creates a queued run and enqueues it; the request returns at once. */
export async function createManualRun(website, user) {
  const inFlight = await AuditRun.findOne({ websiteId: website._id, status: { $in: ['queued', 'running'] } });
  if (inFlight) return { run: inFlight, created: false };
  // One manual run per site per minute: double clicks collapse to the same slotKey.
  const bucket = new Date(Math.floor(Date.now() / MIN) * MIN).toISOString();
  const slotKey = `${website._id}:manual:${bucket}`;
  const res = await AuditRun.updateOne(
    { slotKey },
    { $setOnInsert: { slotKey, websiteId: website._id, userId: website.userId, trigger: 'manual', status: 'queued' } },
    { upsert: true }
  );
  const run = await AuditRun.findOne({ slotKey });
  if (res.upsertedId) await enqueue(JOB.AUDIT, { runId: String(run._id) }, { priority: priorityFor(user.plan) });
  return { run, created: Boolean(res.upsertedId) };
}

async function notifyFailure(run, site, reason) {
  try {
    const owner = await User.findById(run.userId).select('email');
    if (!owner) return;
    await sendMail({
      to: owner.email,
      subject: `Audit failed for ${site?.host || 'your website'}`,
      text: `FlowPilot could not audit ${site?.url || ''}.\nReason: ${reason}\n\nSee the run history: ${env.CLIENT_URL}/websites/${run.websiteId}`,
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'failure alert email not sent');
  }
}

/**
 * Executes one audit run. Idempotent and retry-safe:
 * - claims the run with an atomic findOneAndUpdate (queued, or running with an expired lease);
 *   a second worker/duplicate job finds nothing to claim and exits;
 * - a run already 'succeeded' or 'failed' is never redone;
 * - every error is caught: transient ones are rescheduled with backoff, permanent ones mark the
 *   run failed with a reason. The job itself never throws.
 */
export async function executeAudit(runId, now = new Date()) {
  const run = await AuditRun.findOneAndUpdate(
    {
      _id: runId,
      $or: [
        { status: 'queued', $or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: now } }] },
        { status: 'running', lockedUntil: { $lt: now } },
      ],
    },
    { $set: { status: 'running', lockedUntil: new Date(now.getTime() + LEASE_MS), startedAt: now }, $inc: { attempts: 1 } },
    { returnDocument: 'after' }
  );
  if (!run) return { skipped: true };

  const site = await Website.findById(run.websiteId);
  if (!site) {
    await AuditRun.updateOne({ _id: run._id }, { $set: { status: 'failed', error: 'Website was deleted', finishedAt: new Date(), lockedUntil: null } });
    return { status: 'failed' };
  }

  try {
    const report = await auditImpl(site.url);
    const owner = await User.findById(run.userId).select('plan').lean();
    const aiEnabled = getPlan(owner?.plan).ai;
    const finishedAt = new Date();
    const saved = await AuditRun.findOneAndUpdate(
      { _id: run._id, status: 'running' },
      {
        $set: {
          status: 'succeeded',
          report,
          score: report.overallScore,
          error: null,
          finishedAt,
          durationMs: finishedAt - run.startedAt,
          lockedUntil: null,
          nextRetryAt: null,
          aiStatus: aiEnabled ? 'pending' : 'not_applicable',
        },
      },
      { returnDocument: 'after' }
    );
    if (!saved) return { skipped: true };
    await Website.updateOne(
      { _id: site._id },
      { $set: { lastRunAt: finishedAt, lastRunStatus: 'succeeded', lastScore: report.overallScore } }
    );
    if (aiEnabled) await enqueue(JOB.AI, { runId: String(run._id) }, { priority: priorityFor(owner?.plan) });
    return { status: 'succeeded', score: report.overallScore };
  } catch (err) {
    const transient = !err.permanent;
    const reason = String(err.message || 'Audit failed').slice(0, 500);
    if (transient && run.attempts < MAX_AUDIT_ATTEMPTS) {
      const retryAt = new Date(Date.now() + auditBackoffMs(run.attempts));
      await AuditRun.updateOne(
        { _id: run._id, status: 'running' },
        { $set: { status: 'queued', error: `Attempt ${run.attempts} failed: ${reason}`, nextRetryAt: retryAt, lockedUntil: null } }
      );
      await enqueue(JOB.AUDIT, { runId: String(run._id) }, { runAt: retryAt });
      logger.info({ runId: String(run._id), attempt: run.attempts, retryAt }, 'audit will retry');
      return { status: 'retrying', retryAt };
    }
    const finishedAt = new Date();
    await AuditRun.updateOne(
      { _id: run._id, status: 'running' },
      { $set: { status: 'failed', error: reason, finishedAt, durationMs: finishedAt - run.startedAt, lockedUntil: null, nextRetryAt: null } }
    );
    await Website.updateOne({ _id: site._id }, { $set: { lastRunAt: finishedAt, lastRunStatus: 'failed' } });
    await notifyFailure(run, site, reason);
    return { status: 'failed', reason };
  }
}

/** AI step: reads the saved report (never raw HTML). Same claim/retry pattern on aiStatus. */
export async function executeAi(runId, now = new Date()) {
  const run = await AuditRun.findOneAndUpdate(
    {
      _id: runId,
      status: 'succeeded',
      $or: [{ aiStatus: 'pending' }, { aiStatus: 'running', aiLockedUntil: { $lt: now } }],
    },
    { $set: { aiStatus: 'running', aiLockedUntil: new Date(now.getTime() + LEASE_MS) }, $inc: { aiAttempts: 1 } },
    { returnDocument: 'after' }
  );
  if (!run) return { skipped: true };

  const provider = getSuggestionProvider();
  try {
    const result = await provider.suggest(compactReport(run.report));
    await AuditRun.updateOne(
      { _id: run._id, aiStatus: 'running' },
      { $set: { aiStatus: 'succeeded', aiSummary: result.summary, suggestions: result.suggestions, aiModel: `${provider.name}:${provider.model}`, aiError: null, aiLockedUntil: null } }
    );
    return { status: 'succeeded', count: result.suggestions.length };
  } catch (err) {
    const reason = String(err.message || 'AI step failed').slice(0, 500);
    if (!err.permanent && run.aiAttempts < MAX_AI_ATTEMPTS) {
      const retryAt = new Date(Date.now() + aiBackoffMs(run.aiAttempts));
      await AuditRun.updateOne(
        { _id: run._id, aiStatus: 'running' },
        { $set: { aiStatus: 'pending', aiError: `Attempt ${run.aiAttempts} failed: ${reason}`, aiLockedUntil: null } }
      );
      await enqueue(JOB.AI, { runId: String(run._id) }, { runAt: retryAt });
      return { status: 'retrying', retryAt };
    }
    await AuditRun.updateOne(
      { _id: run._id, aiStatus: 'running' },
      { $set: { aiStatus: 'failed', aiError: reason, aiLockedUntil: null } }
    );
    return { status: 'failed', reason };
  }
}

/** Re-request suggestions for an older run, e.g. after upgrading or when the AI step failed. */
export async function requestAiForRun(run, user) {
  if (!getPlan(user.plan).ai) return null;
  if (run.status !== 'succeeded' || ['pending', 'running', 'succeeded'].includes(run.aiStatus)) return run;
  const updated = await AuditRun.findOneAndUpdate(
    { _id: run._id, aiStatus: { $in: ['not_applicable', 'failed'] } },
    { $set: { aiStatus: 'pending', aiAttempts: 0, aiError: null } },
    { returnDocument: 'after' }
  );
  if (updated) await enqueue(JOB.AI, { runId: String(run._id) }, { priority: priorityFor(user.plan) });
  return updated || run;
}
