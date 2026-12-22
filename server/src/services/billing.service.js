import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { applyPlanLimits } from './plan.service.js';
import { sendMail } from './email/mailer.js';
import { badRequest, conflict, HttpError } from '../utils/httpError.js';
import { logger } from '../utils/logger.js';

/**
 * Billing with Razorpay Subscriptions in TEST mode.
 * Flow: server creates a subscription -> browser pays in Razorpay Checkout (embedded form) ->
 * server verifies the payment signature -> webhooks keep state in sync from then on.
 */
let client;
export function getRazorpay() {
  if (!client) {
    if (!env.RAZORPAY_KEY_ID.startsWith('rzp_test_') || !env.RAZORPAY_KEY_SECRET) {
      throw new HttpError(503, 'Billing is not configured (Razorpay *test* keys are required)', 'BILLING_NOT_CONFIGURED');
    }
    client = new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
  }
  return client;
}
export function setRazorpayClient(c) {
  client = c;
}

export const rzpPlanFor = (planId) =>
  ({ pro: env.RAZORPAY_PLAN_PRO, business: env.RAZORPAY_PLAN_BUSINESS })[planId] || null;

export function appPlanFor(rzpPlanId) {
  if (rzpPlanId && rzpPlanId === env.RAZORPAY_PLAN_PRO) return 'pro';
  if (rzpPlanId && rzpPlanId === env.RAZORPAY_PLAN_BUSINESS) return 'business';
  return null;
}

// authenticated = mandate set, first charge due; pending = a charge failed and Razorpay is
// retrying (grace period). Both keep the paid plan.
const PAID = new Set(['authenticated', 'active', 'pending']);
const ENDED = new Set(['halted', 'cancelled', 'completed', 'expired']);

/** Constant-time HMAC-SHA256 check (hex). */
export function verifyHmac(payload, signature, secret) {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const apiError = (err) => {
  const msg = err?.error?.description || err?.message || 'Payment provider error';
  return new HttpError(502, `Razorpay: ${msg}`, 'BILLING_PROVIDER_ERROR');
};

async function openSubscription(user, planId, rzpPlan, extraNotes = {}) {
  try {
    return await getRazorpay().subscriptions.create({
      plan_id: rzpPlan,
      total_count: 120, // monthly for up to 10 years; cancel any time
      customer_notify: 1,
      notes: { userId: String(user._id), plan: planId, ...extraNotes },
    });
  } catch (err) {
    throw apiError(err);
  }
}

const checkoutSession = (user, sub, planId) => ({
  keyId: env.RAZORPAY_KEY_ID,
  subscriptionId: sub.id,
  plan: planId,
  name: 'FlowPilot',
  prefill: { email: user.email, name: user.name || '' },
});

export async function createCheckout(user, planId) {
  const rzpPlan = rzpPlanFor(planId);
  if (!rzpPlan) throw badRequest('Unknown plan', 'UNKNOWN_PLAN');
  if (user.subscription && PAID.has(user.subscription.status)) {
    throw conflict('You already have an active subscription. Use "Change plan" instead.', 'ALREADY_SUBSCRIBED');
  }
  const sub = await openSubscription(user, planId, rzpPlan);
  // Remember the pending subscription so webhooks/verification can map it to this user.
  await User.updateOne(
    { _id: user._id },
    { $set: { subscription: { id: sub.id, status: sub.status, planId: rzpPlan, cancelAtPeriodEnd: false } } }
  );
  return checkoutSession(user, sub, planId);
}

/** Cancels the subscription a paid replacement supersedes. Best effort: it may already be gone. */
async function cancelReplaced(oldId, newId) {
  try {
    await getRazorpay().subscriptions.cancel(oldId, false);
    logger.info({ oldId, newId }, 'replaced subscription cancelled');
  } catch (err) {
    logger.warn({ oldId, newId, err: err?.error?.description || err?.message }, 'could not cancel replaced subscription');
  }
}

/**
 * Pulls the subscription's *current* state from Razorpay and writes it to the user. Because we
 * always re-fetch instead of trusting the event payload, out-of-order or repeated events
 * converge on the same final state.
 */
export async function syncSubscription(subscriptionId) {
  const sub = await getRazorpay().subscriptions.fetch(subscriptionId);
  let user = await User.findOne({ 'subscription.id': sub.id });
  if (!user && sub.notes?.userId) user = await User.findById(sub.notes.userId);
  if (!user) {
    logger.warn({ subscriptionId }, 'subscription for unknown user');
    return null;
  }
  // A late event for an old, ended subscription must not clobber a newer one.
  if (user.subscription?.id && user.subscription.id !== sub.id && !PAID.has(sub.status)) return user;

  const mapped = appPlanFor(sub.plan_id);
  let newPlan = user.plan;
  if (PAID.has(sub.status) && mapped) newPlan = mapped;
  else if (ENDED.has(sub.status)) newPlan = 'free';
  // 'created' (checkout opened but not paid) leaves the plan unchanged.

  const previousPlan = user.plan;
  const previousSubId = user.subscription?.id;
  user.plan = newPlan;
  if (user.pendingSubscriptionId === sub.id && PAID.has(sub.status)) user.pendingSubscriptionId = undefined;
  user.subscription = {
    id: sub.id,
    status: sub.status,
    planId: sub.plan_id,
    currentPeriodEnd: sub.current_end ? new Date(sub.current_end * 1000) : undefined,
    cancelAtPeriodEnd: ENDED.has(sub.status) ? false : Boolean(user.subscription?.id === sub.id && user.subscription?.cancelAtPeriodEnd),
    pastDueSince: sub.status === 'pending' ? user.subscription?.pastDueSince || new Date() : undefined,
  };
  user.billingSyncedAt = new Date();
  await user.save();

  // A paid replacement (plan change on a UPI mandate) supersedes the old subscription: stop it so
  // the customer is not charged twice. Runs from verify or the webhook, whichever arrives first.
  const replaces = sub.notes?.replaces;
  if (replaces && replaces !== sub.id && PAID.has(sub.status) && previousSubId === replaces) await cancelReplaced(replaces, sub.id);

  if (previousPlan !== newPlan) {
    const limits = await applyPlanLimits(user._id, newPlan);
    logger.info({ userId: String(user._id), from: previousPlan, to: newPlan, ...limits }, 'plan changed');
  }
  return user;
}

/**
 * Fallback when the checkout signature does not match our key secret (for example right after
 * a secret rotation in the Razorpay dashboard). Asks Razorpay directly: the payment must be
 * captured/authorized and must belong to an invoice of this exact subscription. The answer comes
 * from Razorpay's API, never from the browser, so it cannot be forged.
 */
async function confirmPaymentWithRazorpay(paymentId, subscriptionId) {
  try {
    const rzp = getRazorpay();
    const payment = await rzp.payments.fetch(paymentId);
    if (!['captured', 'authorized'].includes(payment?.status) || !payment.invoice_id) return false;
    const invoice = await rzp.invoices.fetch(payment.invoice_id);
    return invoice?.subscription_id === subscriptionId;
  } catch (err) {
    logger.warn({ err: err?.error?.description || err?.message, paymentId }, 'razorpay payment lookup failed');
    return false;
  }
}

/** Called by the browser after Razorpay Checkout succeeds. Signature = HMAC(payment_id|subscription_id, key_secret). */
export async function verifyCheckout(user, { razorpay_payment_id, razorpay_subscription_id, razorpay_signature }) {
  const ours = user.subscription?.id === razorpay_subscription_id || (user.pendingSubscriptionId && user.pendingSubscriptionId === razorpay_subscription_id);
  if (!ours) throw badRequest('Subscription does not belong to you', 'SUBSCRIPTION_MISMATCH');
  const ok =
    verifyHmac(`${razorpay_payment_id}|${razorpay_subscription_id}`, razorpay_signature, env.RAZORPAY_KEY_SECRET) ||
    (await confirmPaymentWithRazorpay(razorpay_payment_id, razorpay_subscription_id));
  if (!ok) throw badRequest('Payment signature verification failed', 'BAD_SIGNATURE');
  await syncSubscription(razorpay_subscription_id);
  return (await User.findById(user._id)).toPublic();
}

export async function changePlan(user, planId) {
  const rzpPlan = rzpPlanFor(planId);
  if (!rzpPlan) throw badRequest('Unknown plan', 'UNKNOWN_PLAN');
  if (!user.subscription || !PAID.has(user.subscription.status)) throw badRequest('No active subscription to change', 'NO_SUBSCRIPTION');
  if (user.subscription.planId === rzpPlan) throw badRequest('You are already on this plan', 'SAME_PLAN');
  try {
    await getRazorpay().subscriptions.update(user.subscription.id, { plan_id: rzpPlan, schedule_change_at: 'now', customer_notify: 1 });
  } catch (err) {
    if (!cannotUpdateInPlace(err)) throw apiError(err);
    // UPI mandates are for a fixed amount, so Razorpay refuses to change the plan. Open a new
    // subscription for the new plan instead; the old one is cancelled only once this is paid.
    const sub = await openSubscription(user, planId, rzpPlan, { replaces: user.subscription.id });
    await User.updateOne({ _id: user._id }, { $set: { pendingSubscriptionId: sub.id } });
    return { checkout: checkoutSession(user, sub, planId) };
  }
  await syncSubscription(user.subscription.id);
  return { user: (await User.findById(user._id)).toPublic() };
}

// Razorpay: "subscriptions cannot be updated when payment mode is upi" (also emandate/nach).
const cannotUpdateInPlace = (err) => /cannot be updated when payment mode/i.test(err?.error?.description || err?.message || '');

/** atPeriodEnd=true keeps the plan until the paid period ends; false downgrades right away. */
export async function cancelSubscription(user, { atPeriodEnd = true } = {}) {
  if (!user.subscription || !PAID.has(user.subscription.status)) throw badRequest('No active subscription', 'NO_SUBSCRIPTION');
  try {
    await getRazorpay().subscriptions.cancel(user.subscription.id, atPeriodEnd);
  } catch (err) {
    throw apiError(err);
  }
  if (atPeriodEnd) await User.updateOne({ _id: user._id }, { $set: { 'subscription.cancelAtPeriodEnd': true } });
  await syncSubscription(user.subscription.id);
  return (await User.findById(user._id)).toPublic();
}

async function processEvent(event) {
  const subEntity = event.payload?.subscription?.entity;
  const subId = subEntity?.id || event.payload?.payment?.entity?.subscription_id || null;
  switch (event.event) {
    case 'subscription.authenticated':
    case 'subscription.activated': // payment success / first charge
    case 'subscription.charged': // renewal paid
    case 'subscription.updated': // plan changed
    case 'subscription.resumed':
    case 'subscription.cancelled': // cancelled
    case 'subscription.completed':
    case 'subscription.halted': // all retries failed -> free
    case 'subscription.paused':
      if (subId) await syncSubscription(subId);
      break;
    case 'subscription.pending': // a renewal charge failed; Razorpay will retry
    case 'payment.failed': {
      const user = subId ? await syncSubscription(subId) : null;
      if (user) {
        await sendMail({
          to: user.email,
          subject: 'FlowPilot payment failed',
          text: `We could not charge your card for FlowPilot. Razorpay will retry automatically; your ${user.plan} plan stays active meanwhile.`,
        });
      }
      break;
    }
    default:
      logger.debug({ type: event.event }, 'ignored razorpay event');
  }
}

/**
 * Webhook entry point. 1) verify X-Razorpay-Signature = HMAC-SHA256(raw body, webhook secret),
 * 2) de-duplicate by X-Razorpay-Event-Id (delivery is at-least-once), 3) process, 4) record the
 * outcome. A processing error returns 500 so Razorpay retries.
 */
export async function handleWebhook(rawBody, signature, eventIdHeader) {
  if (!env.RAZORPAY_WEBHOOK_SECRET) throw new HttpError(503, 'Webhook secret not configured', 'BILLING_NOT_CONFIGURED');
  const raw = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  if (!verifyHmac(raw, signature, env.RAZORPAY_WEBHOOK_SECRET)) {
    throw badRequest('Webhook signature verification failed', 'BAD_SIGNATURE');
  }
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    throw badRequest('Invalid webhook JSON', 'BAD_JSON');
  }
  const eventId = eventIdHeader || `${event.event}:${event.payload?.subscription?.entity?.id || ''}:${event.created_at}`;

  const staleProcessing = new Date(Date.now() - 5 * 60 * 1000);
  let claimed;
  try {
    await WebhookEvent.create({ eventId, type: event.event, status: 'processing' });
    claimed = true;
  } catch (err) {
    if (err.code !== 11000) throw err;
    claimed = Boolean(
      await WebhookEvent.findOneAndUpdate(
        { eventId, $or: [{ status: 'failed' }, { status: 'processing', updatedAt: { $lt: staleProcessing } }] },
        { $set: { status: 'processing', error: null } }
      )
    );
  }
  if (!claimed) return { received: true, duplicate: true };

  try {
    await processEvent(event);
    await WebhookEvent.updateOne({ eventId }, { $set: { status: 'processed' } });
    return { received: true };
  } catch (err) {
    await WebhookEvent.updateOne({ eventId }, { $set: { status: 'failed', error: String(err.message).slice(0, 500) } });
    logger.error({ err: err.message, eventId, type: event.event }, 'webhook processing failed');
    throw new HttpError(500, 'Webhook processing failed', 'WEBHOOK_FAILED');
  }
}
