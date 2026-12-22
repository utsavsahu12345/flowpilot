import * as billing from '../services/billing.service.js';
import { publicPlans } from '../config/plans.js';

export async function plans(_req, res) {
  res.json({ plans: publicPlans() });
}

export async function checkout(req, res) {
  res.json(await billing.createCheckout(req.user, req.body.plan));
}

export async function verify(req, res) {
  res.json({ user: await billing.verifyCheckout(req.user, req.body) });
}

export async function changePlan(req, res) {
  // { user } when Razorpay changed the plan in place, { checkout } when the customer must pay a replacement.
  res.json(await billing.changePlan(req.user, req.body.plan));
}

export async function cancel(req, res) {
  res.json({ user: await billing.cancelSubscription(req.user, { atPeriodEnd: req.body.atPeriodEnd }) });
}

export async function webhook(req, res) {
  res.json(await billing.handleWebhook(req.body, req.get('x-razorpay-signature'), req.get('x-razorpay-event-id')));
}
