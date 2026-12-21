import * as admin from '../services/admin.service.js';

export async function listUsers(req, res) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  res.json(await admin.listUsers({ page, limit, q: req.query.q ? String(req.query.q).slice(0, 100) : undefined }));
}

export async function setDisabled(req, res) {
  res.json({ user: await admin.setDisabled(req.user, req.params.id, req.body.disabled) });
}
