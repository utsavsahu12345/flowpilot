import crypto from 'node:crypto';
import request from 'supertest';
import { app, setupDb, teardownDb, clearDb, signup } from './helpers.js';
import { setRazorpayClient } from '../src/services/billing.service.js';
import { User } from '../src/models/User.js';
import { Website } from '../src/models/Website.js';
import { WebhookEvent } from '../src/models/WebhookEvent.js';

const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET;
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;
const hmac = (payload, secret) => crypto.createHmac('sha256', secret).update(payload).digest('hex');

// Fake Razorpay API: subscriptions.fetch returns whatever state we set (the "source of truth").
const subs = new Map();
const calls = [];
const fakeRzp = {
  subscriptions: {
    fetch: async (id) => subs.get(id),
    create: async (params) => {
      calls.push(['create', params]);
      return sub(`sub_${subs.size + 1}`, { status: 'created', plan: params.plan_id, notes: params.notes });
    },
    update: async (id, params) => {
      calls.push(['update', id, params]);
      return sub(id, { plan: params.plan_id });
    },
    cancel: async (id, atEnd) => {
      calls.push(['cancel', id, atEnd]);
      return atEnd ? subs.get(id) : sub(id, { status: 'cancelled', plan: subs.get(id).plan_id });
    },
  },
};

function sub(id, { status = 'active', plan = 'plan_pro_test', notes = {} } = {}) {
  const s = { id, entity: 'subscription', plan_id: plan, status, notes, current_end: Math.floor(Date.now() / 1000) + 30 * 86400 };
  subs.set(id, s);
  return s;
}

const evt = (type, subscription) => ({ entity: 'event', event: type, payload: { subscription: { entity: subscription } }, created_at: Math.floor(Date.now() / 1000) });

function signed(event, eventId) {
  const body = JSON.stringify(event);
  return request(app)
    .post('/api/billing/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', hmac(body, WEBHOOK_SECRET))
    .set('x-razorpay-event-id', eventId)
    .send(body);
}

async function linkSub(userId, id, plan = 'plan_pro_test') {
  await User.updateOne({ _id: userId }, { $set: { subscription: { id, status: 'created', planId: plan } } });
}

beforeAll(async () => {
  await setupDb();
  setRazorpayClient(fakeRzp);
});
afterAll(teardownDb);
beforeEach(async () => {
  await clearDb();
  subs.clear();
  calls.length = 0;
});

describe('razorpay webhook', () => {
  it('rejects forged or missing signatures', async () => {
    const body = JSON.stringify(evt('subscription.activated', sub('sub_x')));
    const forged = await request(app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('x-razorpay-signature', hmac(body, 'wrong')).send(body);
    expect(forged.status).toBe(400);
    expect(forged.body.error.code).toBe('BAD_SIGNATURE');
    const none = await request(app).post('/api/billing/webhook').set('Content-Type', 'application/json').send(body);
    expect(none.status).toBe(400);
  });

  it('payment success upgrades the plan; duplicate deliveries are processed once', async () => {
    const { user } = await signup();
    await linkSub(user.id, 'sub_1', 'plan_business_test');
    const s = sub('sub_1', { plan: 'plan_business_test' });
    const r1 = await signed(evt('subscription.activated', s), 'evt_1');
    const r2 = await signed(evt('subscription.activated', s), 'evt_1');
    expect(r1.status).toBe(200);
    expect(r2.body.duplicate).toBe(true);
    expect(await WebhookEvent.countDocuments({ eventId: 'evt_1' })).toBe(1);
    const u = await User.findById(user.id);
    expect(u.plan).toBe('business');
    expect(u.subscription.status).toBe('active');
  });

  it('plan change, payment failure and cancellation sync state (downgrade pauses extra sites)', async () => {
    const { user } = await signup('x@example.com');
    await User.updateOne({ _id: user.id }, { $set: { plan: 'business' } });
    await linkSub(user.id, 'sub_2', 'plan_business_test');
    await Website.insertMany(
      Array.from({ length: 3 }, (_, i) => ({ userId: user.id, url: `https://s${i}.example.com/`, host: `s${i}.example.com`, intervalMin: 15, status: 'active' }))
    );

    await signed(evt('subscription.updated', sub('sub_2', { plan: 'plan_pro_test' })), 'evt_a');
    expect((await User.findById(user.id)).plan).toBe('pro');
    expect(await Website.countDocuments({ userId: user.id, intervalMin: 15 })).toBe(0); // raised to hourly

    await signed(evt('subscription.pending', sub('sub_2', { status: 'pending' })), 'evt_b');
    let u = await User.findById(user.id);
    expect(u.subscription.status).toBe('pending');
    expect(u.plan).toBe('pro'); // grace while Razorpay retries the charge

    await signed(evt('subscription.halted', sub('sub_2', { status: 'halted' })), 'evt_c');
    u = await User.findById(user.id);
    expect(u.plan).toBe('free');
    expect(await Website.countDocuments({ userId: user.id, status: 'active' })).toBe(1);
    expect(await Website.countDocuments({ userId: user.id, pausedReason: 'plan_limit' })).toBe(2);
  });

  it('out-of-order events converge because state is re-fetched from Razorpay', async () => {
    const { user } = await signup('o@example.com');
    await linkSub(user.id, 'sub_3');
    sub('sub_3', { plan: 'plan_business_test' }); // current truth at Razorpay
    await signed(evt('subscription.updated', subs.get('sub_3')), 'evt_new');
    await signed(evt('subscription.activated', { ...subs.get('sub_3'), plan_id: 'plan_pro_test' }), 'evt_old'); // late, stale payload
    expect((await User.findById(user.id)).plan).toBe('business');
  });
});

describe('checkout flow', () => {
  it('creates a subscription for paid plans only and links it to the user', async () => {
    const { token, user } = await signup('c@example.com');
    const ok = await request(app).post('/api/billing/checkout').set('Authorization', `Bearer ${token}`).send({ plan: 'pro' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ keyId: 'rzp_test_dummy', plan: 'pro' });
    expect(ok.body.subscriptionId).toMatch(/^sub_/);
    expect(calls[0][1].notes.userId).toBe(user.id);
    expect((await User.findById(user.id)).plan).toBe('free'); // not paid yet
    const bad = await request(app).post('/api/billing/checkout').set('Authorization', `Bearer ${token}`).send({ plan: 'free' });
    expect(bad.status).toBe(400);
  });

  it('verifies the checkout payment signature before trusting it', async () => {
    const { token, user } = await signup('v@example.com');
    const { body } = await request(app).post('/api/billing/checkout').set('Authorization', `Bearer ${token}`).send({ plan: 'pro' });
    const subId = body.subscriptionId;
    const payment = 'pay_test123';

    const forged = await request(app)
      .post('/api/billing/verify')
      .set('Authorization', `Bearer ${token}`)
      .send({ razorpay_payment_id: payment, razorpay_subscription_id: subId, razorpay_signature: hmac(`${payment}|${subId}`, 'wrong') });
    expect(forged.status).toBe(400);

    sub(subId, { status: 'active', plan: 'plan_pro_test', notes: { userId: user.id } }); // Razorpay marks it paid
    const ok = await request(app)
      .post('/api/billing/verify')
      .set('Authorization', `Bearer ${token}`)
      .send({ razorpay_payment_id: payment, razorpay_subscription_id: subId, razorpay_signature: hmac(`${payment}|${subId}`, KEY_SECRET) });
    expect(ok.status).toBe(200);
    expect(ok.body.user.plan).toBe('pro');
  });

  it('falls back to asking Razorpay when the signature does not match (e.g. rotated secret)', async () => {
    const { token, user } = await signup('f@example.com');
    const { body } = await request(app).post('/api/billing/checkout').set('Authorization', `Bearer ${token}`).send({ plan: 'pro' });
    const subId = body.subscriptionId;
    sub(subId, { status: 'active', plan: 'plan_pro_test', notes: { userId: user.id } });
    const payments = { pay_good: { status: 'captured', invoice_id: 'inv_1' }, pay_other: { status: 'captured', invoice_id: 'inv_2' } };
    const invoices = { inv_1: { subscription_id: subId }, inv_2: { subscription_id: 'sub_someone_else' } };
    fakeRzp.payments = { fetch: async (id) => payments[id] };
    fakeRzp.invoices = { fetch: async (id) => invoices[id] };
    const verify = (payment) =>
      request(app)
        .post('/api/billing/verify')
        .set('Authorization', `Bearer ${token}`)
        .send({ razorpay_payment_id: payment, razorpay_subscription_id: subId, razorpay_signature: hmac('x', 'rotated') });
    try {
      const other = await verify('pay_other'); // paid, but for another subscription
      expect(other.status).toBe(400);
      expect((await User.findById(user.id)).plan).toBe('free');
      const good = await verify('pay_good');
      expect(good.status).toBe(200);
      expect(good.body.user.plan).toBe('pro');
    } finally {
      delete fakeRzp.payments;
      delete fakeRzp.invoices;
    }
  });

  it('UPI subscriptions switch plan through a paid replacement; the old one is cancelled only after payment', async () => {
    const { token, user } = await signup('upi@example.com');
    await linkSub(user.id, 'sub_upi');
    sub('sub_upi', { plan: 'plan_pro_test', notes: { userId: user.id } });
    await signed(evt('subscription.activated', subs.get('sub_upi')), 'evt_upi');
    const update = fakeRzp.subscriptions.update;
    fakeRzp.subscriptions.update = async () => {
      throw { statusCode: 400, error: { description: 'subscriptions cannot be updated when payment mode is upi' } };
    };
    try {
      const res = await request(app).post('/api/billing/change-plan').set('Authorization', `Bearer ${token}`).send({ plan: 'business' });
      expect(res.status).toBe(200);
      const newId = res.body.checkout.subscriptionId;
      expect(newId).not.toBe('sub_upi');
      expect(calls.find((c) => c[0] === 'create')[1].notes.replaces).toBe('sub_upi');
      // Not paid yet: still on Pro, old subscription untouched.
      let u = await User.findById(user.id);
      expect(u.plan).toBe('pro');
      expect(u.subscription.id).toBe('sub_upi');
      expect(calls.some((c) => c[0] === 'cancel')).toBe(false);

      sub(newId, { status: 'active', plan: 'plan_business_test', notes: { userId: user.id, replaces: 'sub_upi' } });
      const payment = 'pay_upi1';
      const ok = await request(app)
        .post('/api/billing/verify')
        .set('Authorization', `Bearer ${token}`)
        .send({ razorpay_payment_id: payment, razorpay_subscription_id: newId, razorpay_signature: hmac(`${payment}|${newId}`, KEY_SECRET) });
      expect(ok.status).toBe(200);
      expect(ok.body.user.plan).toBe('business');
      u = await User.findById(user.id);
      expect(u.subscription.id).toBe(newId);
      expect(u.pendingSubscriptionId).toBeUndefined();
      expect(calls).toContainEqual(['cancel', 'sub_upi', false]);

      // The old subscription's "cancelled" webhook must not downgrade the user.
      await signed(evt('subscription.cancelled', subs.get('sub_upi')), 'evt_upi_cancel');
      expect((await User.findById(user.id)).plan).toBe('business');
    } finally {
      fakeRzp.subscriptions.update = update;
    }
  });

  it('change plan and cancel now go through Razorpay and re-sync', async () => {
    const { token, user } = await signup('ch@example.com');
    await linkSub(user.id, 'sub_9');
    sub('sub_9', { plan: 'plan_pro_test' });
    await signed(evt('subscription.activated', subs.get('sub_9')), 'evt_z');

    const up = await request(app).post('/api/billing/change-plan').set('Authorization', `Bearer ${token}`).send({ plan: 'business' });
    expect(up.status).toBe(200);
    expect(up.body.user.plan).toBe('business');
    expect(calls.find((c) => c[0] === 'update')[2]).toMatchObject({ plan_id: 'plan_business_test', schedule_change_at: 'now' });

    const cancel = await request(app).post('/api/billing/cancel').set('Authorization', `Bearer ${token}`).send({ atPeriodEnd: false });
    expect(cancel.status).toBe(200);
    expect(cancel.body.user.plan).toBe('free');
  });
});
