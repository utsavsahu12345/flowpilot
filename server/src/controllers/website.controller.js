import * as websites from '../services/website.service.js';
import { requestAiForRun } from '../services/run.service.js';
import { AuditRun } from '../models/AuditRun.js';
import { notFound, forbidden } from '../utils/httpError.js';

export async function list(req, res) {
  res.json({ websites: await websites.listWebsites(req.user) });
}

export async function create(req, res) {
  const result = await websites.createWebsite(req.user, req.body);
  res.status(201).json(result);
}

export async function get(req, res) {
  const site = await websites.getOwnedWebsite(req.user, req.params.id);
  res.json({ website: site.toPublic() });
}

export async function update(req, res) {
  res.json({ website: await websites.updateWebsite(req.user, req.params.id, req.body) });
}

export async function setStatus(req, res) {
  res.json({ website: await websites.setWebsiteActive(req.user, req.params.id, req.body.active) });
}

export async function remove(req, res) {
  await websites.deleteWebsite(req.user, req.params.id);
  res.status(204).end();
}

export async function runNow(req, res) {
  const { run, created } = await websites.runWebsiteNow(req.user, req.params.id);
  res.status(created ? 202 : 200).json({ run: { id: String(run._id), status: run.status }, created });
}

export async function listRuns(req, res) {
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  res.json({ runs: await websites.listRuns(req.user, req.params.id, { limit, before: req.query.before }) });
}

export async function getRun(req, res) {
  res.json({ run: await websites.getRun(req.user, req.params.runId) });
}

export async function retryAi(req, res) {
  const run = await AuditRun.findOne({ _id: req.params.runId, userId: req.user._id });
  if (!run) throw notFound('Run not found');
  const updated = await requestAiForRun(run, req.user);
  if (!updated) throw forbidden('AI suggestions are available on the Pro and Business plans', 'PLAN_NO_AI');
  res.status(202).json({ aiStatus: updated.aiStatus });
}
