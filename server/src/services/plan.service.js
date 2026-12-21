import { Website } from '../models/Website.js';
import { getPlan, allowedIntervals } from '../config/plans.js';
import { forbidden } from '../utils/httpError.js';

export function assertIntervalAllowed(planId, intervalMin) {
  const allowed = allowedIntervals(planId);
  if (!allowed.includes(intervalMin)) {
    const plan = getPlan(planId);
    throw forbidden(
      `The ${plan.name} plan allows audits at most every ${formatInterval(plan.minIntervalMin)}. Upgrade for a shorter schedule.`,
      'PLAN_INTERVAL_LIMIT'
    );
  }
}

export async function assertCanActivateSite(user, excludeId) {
  const plan = getPlan(user.plan);
  if (!Number.isFinite(plan.maxSites)) return;
  const filter = { userId: user._id, status: 'active' };
  if (excludeId) filter._id = { $ne: excludeId };
  const active = await Website.countDocuments(filter);
  if (active >= plan.maxSites) {
    throw forbidden(
      `The ${plan.name} plan allows ${plan.maxSites} active website${plan.maxSites > 1 ? 's' : ''}. Upgrade or pause another site.`,
      'PLAN_SITE_LIMIT'
    );
  }
}

/**
 * Re-applies a plan's limits to a user's websites after any plan change.
 * Downgrade (e.g. Business with 40 sites -> Free):
 *   - keep the N most recently created active sites running, pause the rest with
 *     pausedReason 'plan_limit' (data and history are kept, nothing is deleted);
 *   - raise any interval below the new plan minimum to that minimum.
 * Upgrade: sites paused by 'plan_limit' resume (oldest first) up to the new limit.
 * Sites the user paused themselves are never touched.
 */
export async function applyPlanLimits(userId, planId) {
  const plan = getPlan(planId);
  const now = new Date();

  await Website.updateMany(
    { userId, intervalMin: { $lt: plan.minIntervalMin } },
    { $set: { intervalMin: plan.minIntervalMin } }
  );

  const active = await Website.find({ userId, status: 'active' }).sort({ createdAt: -1 }).select('_id');
  const max = plan.maxSites;
  let paused = 0;
  let resumed = 0;

  if (active.length > max) {
    const toPause = active.slice(max).map((w) => w._id);
    const r = await Website.updateMany(
      { _id: { $in: toPause } },
      { $set: { status: 'paused', pausedReason: 'plan_limit' } }
    );
    paused = r.modifiedCount;
  } else {
    const capacity = Number.isFinite(max) ? max - active.length : Infinity;
    if (capacity > 0) {
      const candidates = await Website.find({ userId, status: 'paused', pausedReason: 'plan_limit' })
        .sort({ createdAt: 1 })
        .limit(Number.isFinite(capacity) ? capacity : 0)
        .select('_id');
      if (candidates.length) {
        const r = await Website.updateMany(
          { _id: { $in: candidates.map((c) => c._id) } },
          { $set: { status: 'active', pausedReason: null, nextRunAt: now } }
        );
        resumed = r.modifiedCount;
      }
    }
  }
  return { paused, resumed };
}

export function formatInterval(min) {
  if (min % 1440 === 0) return min === 1440 ? 'day' : `${min / 1440} days`;
  if (min % 60 === 0) return min === 60 ? 'hour' : `${min / 60} hours`;
  return `${min} minutes`;
}
