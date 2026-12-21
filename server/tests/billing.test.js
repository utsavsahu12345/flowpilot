import request from 'supertest';
import Stripe from 'stripe';
import { app, setupDb, teardownDb, clearDb, signup } from './helpers.js';
import { setStripeClient } from '../src/services/billing.service.js';
import { User } from '../src/models/User.js';
import { Website } from '../src/models/Website.js';
import { WebhookEvent } from '../src/models/WebhookEvent.js';

const SECRET = process.env.STRIPE_WEBHOOK_SECRET;

// Fake Stripe API: subscriptions.retrieve returns whatever state we set (the "source of truth").
const subs = new Map();
const fakeStripe = {
  subscriptions: { retrieve: async (id) => subs.get(id) },
  checkout: { sessions: { create: async () => ({ url: 'https://checkout.stripe.com/c/pay/test' }) } },
  customers: { create: async () => ({ id: 'cus_test_1' }) },
};

function sub(id, { status = 'active', price = 'price_pro_test', customer = 'cus_test_1' } = {}) {
  const s = {
    id,
    object: 'subscription',
    customer,
    status,
    cancel_at_period_end: false,
    metadata: {},
    items: { data: [{ price: { id: price }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
  };
  subs.set(id, s);
  return s;
}

function signed(event) {
  const payload = JSON.stringify(event);
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return request(app).post('/api/billing/webhook').set('stripe-signature', header).set('Content-Type', 'application/json').send(payload);
}

const evt = (id, type, object) => ({ id, object: 'event', type, data: { object } });

beforeAll(async () => {
  await setupDb();
  setStripeClient(fakeStripe);
});
afterAll(teardownDb);
beforeEach(async () => {
  await clearDb();
  subs.clear();
});

describe('stripe webhook', () => {
  it('rejects requests without a valid signature', async () => {
    const payload = JSON.stringify(evt('evt_1', 'customer.subscription.updated', sub('sub_1')));
    const forged = Stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_wrong' });
    const r = await request(app).post('/api/billing/webhook').set('stripe-signature', forged).set('Content-Type', 'application/json').send(payload);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('BAD_SIGNATURE');
    const none = await request(app).post('/api/billing/webhook').set('Content-Type', 'application/json').send(payload);
    expect(none.status).toBe(400);
  });

  it('payment success upgrades the plan; duplicate deliveries are processed once', async () => {
    const { user } = await signup();
    await User.updateOne({ _id: user.id }, { $set: { stripeCustomerId: 'cus_test_1' } });
    const s = sub('sub_1', { price: 'price_business_test' });
    const event = evt('evt_checkout', 'checkout.session.completed', {
      id: 'cs_1', mode: 'subscription', subscription: s.id, customer: 'cus_test_1', client_reference_id: user.id,
    });
    const r1 = await signed(event);
    const r2 = await signed(event);
    expect(r1.status).toBe(200);
    expect(r2.body.duplicate).toBe(true);
    expect(await WebhookEvent.countDocuments({ eventId: 'evt_checkout' })).toBe(1);
    const u = await User.findById(user.id);
    expect(u.plan).toBe('business');
    expect(u.subscription.status).toBe('active');
  });

  it('plan change, payment failure and cancellation sync state (and downgrade pauses extra sites)', async () => {
    const { user } = await signup('x@example.com');
    await User.updateOne({ _id: user.id }, { $set: { stripeCustomerId: 'cus_test_1', plan: 'business' } });
    await Website.insertMany(
      Array.from({ length: 3 }, (_, i) => ({ userId: user.id, url: `https://s${i}.example.com/`, host: `s${i}.example.com`, intervalMin: 15, status: 'active' }))
    );

    sub('sub_2', { price: 'price_pro_test' });
    await signed(evt('evt_a', 'customer.subscription.updated', subs.get('sub_2')));
    expect((await User.findById(user.id)).plan).toBe('pro');
    expect(await Website.countDocuments({ userId: user.id, intervalMin: 15 })).toBe(0); // raised to hourly

    sub('sub_2', { price: 'price_pro_test', status: 'past_due' });
    await signed(evt('evt_b', 'invoice.payment_failed', { id: 'in_1', subscription: 'sub_2' }));
    let u = await User.findById(user.id);
    expect(u.subscription.status).toBe('past_due');
    expect(u.plan).toBe('pro'); // grace period while Stripe retries the card

    sub('sub_2', { price: 'price_pro_test', status: 'canceled' });
    await signed(evt('evt_c', 'customer.subscription.deleted', subs.get('sub_2')));
    u = await User.findById(user.id);
    expect(u.plan).toBe('free');
    expect(await Website.countDocuments({ userId: user.id, status: 'active' })).toBe(1);
    expect(await Website.countDocuments({ userId: user.id, pausedReason: 'plan_limit' })).toBe(2);
  });

  it('out-of-order events converge because state is re-fetched from Stripe', async () => {
    const { user } = await signup('o@example.com');
    await User.updateOne({ _id: user.id }, { $set: { stripeCustomerId: 'cus_test_1' } });
    sub('sub_3', { price: 'price_business_test' }); // current truth at Stripe
    const staleObject = { ...subs.get('sub_3'), items: { data: [{ price: { id: 'price_pro_test' } }] } };
    await signed(evt('evt_new', 'customer.subscription.updated', subs.get('sub_3')));
    await signed(evt('evt_old', 'customer.subscription.updated', staleObject)); // late, stale payload
    expect((await User.findById(user.id)).plan).toBe('business');
  });
});

describe('checkout', () => {
  it('creates a hosted checkout session for paid plans only', async () => {
    const { token } = await signup('c@example.com');
    const ok = await request(app).post('/api/billing/checkout').set('Authorization', `Bearer ${token}`).send({ plan: 'pro' });
    expect(ok.status).toBe(200);
    expect(ok.body.url).toMatch(/checkout\.stripe\.com/);
    const bad = await request(app).post('/api/billing/checkout').set('Authorization', `Bearer ${token}`).send({ plan: 'free' });
    expect(bad.status).toBe(400);
  });
});
