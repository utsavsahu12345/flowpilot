import Stripe from 'stripe';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { applyPlanLimits } from './plan.service.js';
import { sendMail } from './email/mailer.js';
import { badRequest, conflict, HttpError } from '../utils/httpError.js';
import { logger } from '../utils/logger.js';

let stripeClient;
export function getStripe() {
  if (!stripeClient) {
    if (!env.STRIPE_SECRET_KEY || !env.STRIPE_SECRET_KEY.startsWith('sk_test_')) {
      throw new HttpError(503, 'Billing is not configured (a Stripe *test* secret key is required)', 'BILLING_NOT_CONFIGURED');
    }
    stripeClient = new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 20000 });
  }
  return stripeClient;
}
export function setStripeClient(c) {
  stripeClient = c;
}

export const priceForPlan = (planId) =>
  ({ pro: env.STRIPE_PRICE_PRO, business: env.STRIPE_PRICE_BUSINESS })[planId] || null;

export function planForPrice(priceId) {
  if (priceId && priceId === env.STRIPE_PRICE_PRO) return 'pro';
  if (priceId && priceId === env.STRIPE_PRICE_BUSINESS) return 'business';
  return null;
}

const PAID_STATUSES = new Set(['active', 'trialing', 'past_due']); // past_due = Stripe dunning grace

async function ensureCustomer(user) {
  if (user.stripeCustomerId) return user.stripeCustomerId;
  const customer = await getStripe().customers.create({
    email: user.email,
    name: user.name || undefined,
    metadata: { userId: String(user._id) },
  });
  await User.updateOne({ _id: user._id, stripeCustomerId: null }, { $set: { stripeCustomerId: customer.id } });
  const fresh = await User.findById(user._id);
  return fresh.stripeCustomerId;
}

export async function createCheckoutSession(user, planId) {
  const price = priceForPlan(planId);
  if (!price) throw badRequest('Unknown plan', 'UNKNOWN_PLAN');
  if (user.subscription && PAID_STATUSES.has(user.subscription.status)) {
    throw conflict('You already have a subscription. Use "Manage billing" to change plans.', 'ALREADY_SUBSCRIBED');
  }
  const customer = await ensureCustomer(user);
  const session = await getStripe().checkout.sessions.create({
    mode: 'subscription',
    customer,
    client_reference_id: String(user._id),
    line_items: [{ price, quantity: 1 }],
    subscription_data: { metadata: { userId: String(user._id) } },
    success_url: `${env.CLIENT_URL}/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.CLIENT_URL}/billing?checkout=cancelled`,
  });
  return { url: session.url };
}

export async function createPortalSession(user) {
  if (!user.stripeCustomerId) throw badRequest('No billing account yet; choose a plan first', 'NO_CUSTOMER');
  const session = await getStripe().billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: `${env.CLIENT_URL}/billing`,
  });
  return { url: session.url };
}

/**
 * Pulls the subscription's *current* state from Stripe and writes it to the user.
 * Because we always re-fetch instead of trusting the event payload, events arriving out of
 * order or twice converge on the same final state.
 */
export async function syncSubscription(subscriptionId) {
  const stripe = getStripe();
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
  let user = await User.findOne({ stripeCustomerId: customerId });
  if (!user && sub.metadata?.userId) user = await User.findById(sub.metadata.userId);
  if (!user) {
    logger.warn({ subscriptionId, customerId }, 'subscription for unknown user');
    return null;
  }
  // Ignore a stale cancelled subscription if the user already moved to a different one.
  if (user.subscription?.id && user.subscription.id !== sub.id && !PAID_STATUSES.has(sub.status)) {
    return user;
  }

  const item = sub.items?.data?.[0];
  const priceId = item?.price?.id;
  const periodEnd = item?.current_period_end ?? sub.current_period_end;
  const pricePlan = planForPrice(priceId);
  const newPlan = PAID_STATUSES.has(sub.status) && pricePlan ? pricePlan : sub.status === 'incomplete' ? user.plan : 'free';
  const previousPlan = user.plan;

  user.stripeCustomerId = customerId;
  user.plan = newPlan;
  user.subscription = {
    id: sub.id,
    status: sub.status,
    priceId,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : undefined,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    pastDueSince: sub.status === 'past_due' ? user.subscription?.pastDueSince || new Date() : undefined,
  };
  user.billingSyncedAt = new Date();
  await user.save();

  if (previousPlan !== newPlan) {
    const limits = await applyPlanLimits(user._id, newPlan);
    logger.info({ userId: String(user._id), from: previousPlan, to: newPlan, ...limits }, 'plan changed');
  }
  return user;
}

function subscriptionIdFromInvoice(invoice) {
  return (
    invoice.subscription ||
    invoice.parent?.subscription_details?.subscription ||
    invoice.lines?.data?.[0]?.parent?.subscription_item_details?.subscription ||
    null
  );
}

async function processEvent(event) {
  const obj = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed':
      if (obj.mode === 'subscription' && obj.subscription) {
        if (obj.customer && obj.client_reference_id) {
          await User.updateOne(
            { _id: obj.client_reference_id, stripeCustomerId: null },
            { $set: { stripeCustomerId: obj.customer } }
          );
        }
        await syncSubscription(typeof obj.subscription === 'string' ? obj.subscription : obj.subscription.id);
      }
      break;
    case 'customer.subscription.created':
    case 'customer.subscription.updated': // plan changed, cancel scheduled, status change
    case 'customer.subscription.deleted': // cancelled
      await syncSubscription(obj.id);
      break;
    case 'invoice.paid':
    case 'invoice.payment_succeeded': {
      const subId = subscriptionIdFromInvoice(obj);
      if (subId) await syncSubscription(subId);
      break;
    }
    case 'invoice.payment_failed': {
      const subId = subscriptionIdFromInvoice(obj);
      const user = subId ? await syncSubscription(subId) : null;
      if (user) {
        await sendMail({
          to: user.email,
          subject: 'FlowPilot payment failed',
          text: `We could not charge your card for FlowPilot. Stripe will retry automatically; update your card in "Manage billing" to keep your ${user.plan} plan.`,
        });
      }
      break;
    }
    default:
      logger.debug({ type: event.type }, 'ignored stripe event');
  }
}

/**
 * Webhook entry point. 1) verify the Stripe signature on the raw body, 2) de-duplicate by
 * event id (Stripe delivers at-least-once), 3) process, 4) record the outcome. A processing
 * error returns 500 so Stripe retries later.
 */
export async function handleWebhook(rawBody, signature) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new HttpError(503, 'Webhook secret not configured', 'BILLING_NOT_CONFIGURED');
  let event;
  try {
    event = Stripe.webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    throw badRequest(`Webhook signature verification failed: ${err.message}`, 'BAD_SIGNATURE');
  }

  const staleProcessing = new Date(Date.now() - 5 * 60 * 1000);
  let claimed;
  try {
    await WebhookEvent.create({ eventId: event.id, type: event.type, status: 'processing' });
    claimed = true;
  } catch (err) {
    if (err.code !== 11000) throw err;
    // Already seen: only re-process if the earlier attempt failed or died mid-way.
    claimed = Boolean(
      await WebhookEvent.findOneAndUpdate(
        { eventId: event.id, $or: [{ status: 'failed' }, { status: 'processing', updatedAt: { $lt: staleProcessing } }] },
        { $set: { status: 'processing', error: null } }
      )
    );
  }
  if (!claimed) return { received: true, duplicate: true };

  try {
    await processEvent(event);
    await WebhookEvent.updateOne({ eventId: event.id }, { $set: { status: 'processed' } });
    return { received: true };
  } catch (err) {
    await WebhookEvent.updateOne({ eventId: event.id }, { $set: { status: 'failed', error: String(err.message).slice(0, 500) } });
    logger.error({ err: err.message, eventId: event.id, type: event.type }, 'webhook processing failed');
    throw new HttpError(500, 'Webhook processing failed', 'WEBHOOK_FAILED');
  }
}

/** Fallback used on the checkout success page: syncs from the session the user just completed. */
export async function syncCheckoutSession(user, sessionId) {
  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  if (session.client_reference_id !== String(user._id)) throw badRequest('Session does not belong to you', 'SESSION_MISMATCH');
  if (session.subscription) {
    await syncSubscription(typeof session.subscription === 'string' ? session.subscription : session.subscription.id);
  }
  return (await User.findById(user._id)).toPublic();
}
