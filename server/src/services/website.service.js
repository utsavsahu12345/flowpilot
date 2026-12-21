import { Website } from '../models/Website.js';
import { AuditRun } from '../models/AuditRun.js';
import { validateLiveWebsite as defaultValidator } from './urlValidator.js';
import { assertCanActivateSite, assertIntervalAllowed } from './plan.service.js';
import { createManualRun } from './run.service.js';
import { conflict, notFound, forbidden } from '../utils/httpError.js';
import { getPlan } from '../config/plans.js';

let validator = defaultValidator;
export function setUrlValidator(fn) {
  validator = fn || defaultValidator;
}

export async function getOwnedWebsite(user, id) {
  const site = await Website.findOne({ _id: id, userId: user._id });
  if (!site) throw notFound('Website not found');
  return site;
}

export async function listWebsites(user) {
  const sites = await Website.find({ userId: user._id }).sort({ createdAt: -1 });
  return sites.map((s) => s.toPublic());
}

export async function createWebsite(user, { url, name, intervalMin }) {
  const interval = intervalMin ?? getPlan(user.plan).minIntervalMin;
  // Plan limits are enforced here on the server, before any network work.
  assertIntervalAllowed(user.plan, interval);
  await assertCanActivateSite(user);

  const checked = await validator(url);
  const dup = await Website.findOne({ userId: user._id, host: checked.host });
  if (dup) throw conflict(`You already added ${checked.host}`, 'WEBSITE_EXISTS');

  const site = await Website.create({
    userId: user._id,
    url: checked.url,
    host: checked.host,
    name: name || checked.host,
    intervalMin: interval,
    status: 'active',
    nextRunAt: new Date(), // first audit is picked up by the next scheduler tick
  });
  return { website: site.toPublic(), warning: checked.warning };
}

export async function updateWebsite(user, id, { name, intervalMin }) {
  const site = await getOwnedWebsite(user, id);
  if (intervalMin !== undefined && intervalMin !== site.intervalMin) {
    assertIntervalAllowed(user.plan, intervalMin);
    site.intervalMin = intervalMin;
    // Re-anchor the schedule to the new interval.
    const base = site.lastRunAt || new Date();
    const next = new Date(base.getTime() + intervalMin * 60 * 1000);
    site.nextRunAt = next < new Date() ? new Date() : next;
  }
  if (name !== undefined) site.name = name;
  await site.save();
  return site.toPublic();
}

export async function setWebsiteActive(user, id, active) {
  const site = await getOwnedWebsite(user, id);
  if (active) {
    if (site.status === 'active') return site.toPublic();
    await assertCanActivateSite(user, site._id);
    assertIntervalAllowed(user.plan, site.intervalMin);
    site.status = 'active';
    site.pausedReason = null;
    if (!site.nextRunAt || site.nextRunAt < new Date()) site.nextRunAt = new Date();
  } else {
    site.status = 'paused';
    site.pausedReason = 'user';
  }
  await site.save();
  return site.toPublic();
}

export async function deleteWebsite(user, id) {
  const site = await getOwnedWebsite(user, id);
  await AuditRun.deleteMany({ websiteId: site._id });
  await site.deleteOne();
}

export async function runWebsiteNow(user, id) {
  const site = await getOwnedWebsite(user, id);
  if (site.status !== 'active') throw forbidden('Resume this website before running an audit', 'WEBSITE_PAUSED');
  return createManualRun(site, user);
}

const RUN_LIST_FIELDS = 'status trigger attempts error score startedAt finishedAt durationMs aiStatus createdAt nextRetryAt';

export async function listRuns(user, websiteId, { limit = 20, before } = {}) {
  await getOwnedWebsite(user, websiteId);
  const filter = { websiteId };
  if (before) filter.createdAt = { $lt: new Date(before) };
  const runs = await AuditRun.find(filter).sort({ createdAt: -1 }).limit(limit).select(RUN_LIST_FIELDS).lean();
  return runs.map(({ _id, ...r }) => ({ id: String(_id), ...r }));
}

export async function getRun(user, runId) {
  const run = await AuditRun.findOne({ _id: runId, userId: user._id }).lean();
  if (!run) throw notFound('Run not found');
  const { _id, ...rest } = run;
  return { id: String(_id), ...rest };
}
