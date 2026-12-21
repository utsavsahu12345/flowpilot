import * as billing from '../services/billing.service.js';
import { publicPlans } from '../config/plans.js';

export async function plans(_req, res) {
  res.json({ plans: publicPlans() });
}

export async function checkout(req, res) {
  res.json(await billing.createCheckoutSession(req.user, req.body.plan));
}

export async function portal(req, res) {
  res.json(await billing.createPortalSession(req.user));
}

export async function syncSession(req, res) {
  res.json({ user: await billing.syncCheckoutSession(req.user, req.body.sessionId) });
}

export async function webhook(req, res) {
  const result = await billing.handleWebhook(req.body, req.get('stripe-signature'));
  res.json(result);
}
