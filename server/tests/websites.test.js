import request from 'supertest';
import { app, setupDb, teardownDb, clearDb, signup, queued } from './helpers.js';
import { Website } from '../src/models/Website.js';
import { applyPlanLimits } from '../src/services/plan.service.js';

beforeAll(setupDb);
afterAll(teardownDb);
beforeEach(clearDb);

const add = (token, body) => request(app).post('/api/websites').set('Authorization', `Bearer ${token}`).send(body);

describe('plan limits are enforced on the server', () => {
  it('Free: one site, daily only', async () => {
    const { token } = await signup();
    const hourly = await add(token, { url: 'python.org', intervalMin: 60 });
    expect(hourly.status).toBe(403);
    expect(hourly.body.error.code).toBe('PLAN_INTERVAL_LIMIT');

    const ok = await add(token, { url: 'python.org' });
    expect(ok.status).toBe(201);
    expect(ok.body.website.intervalMin).toBe(1440);
    expect(ok.body.website.url).toBe('https://python.org/');

    const second = await add(token, { url: 'nodejs.org' });
    expect(second.status).toBe(403);
    expect(second.body.error.code).toBe('PLAN_SITE_LIMIT');

    const patch = await request(app)
      .patch(`/api/websites/${ok.body.website.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ intervalMin: 15 });
    expect(patch.status).toBe(403);
  });

  it('Pro: hourly allowed, 15 minutes not', async () => {
    const { token } = await signup('p@example.com', 'Passw0rd!', 'pro');
    expect((await add(token, { url: 'python.org', intervalMin: 60 })).status).toBe(201);
    expect((await add(token, { url: 'nodejs.org', intervalMin: 15 })).status).toBe(403);
  });

  it('rejects non-existent domains with a clear error and duplicates', async () => {
    const { token } = await signup('q@example.com', 'Passw0rd!', 'pro');
    const bad = await add(token, { url: 'https://does-not-exist-flowpilot.com' });
    expect(bad.status).toBe(422);
    expect(bad.body.error.message).toMatch(/does not exist/);
    await add(token, { url: 'python.org' });
    expect((await add(token, { url: 'https://python.org/about' })).status).toBe(409);
  });

  it('users cannot see or touch other users\' websites', async () => {
    const a = await signup('owner@example.com');
    const b = await signup('other@example.com');
    const site = (await add(a.token, { url: 'python.org' })).body.website;
    const r = await request(app).get(`/api/websites/${site.id}`).set('Authorization', `Bearer ${b.token}`);
    expect(r.status).toBe(404);
  });

  it('run now enqueues a job instead of auditing in the request, and collapses double clicks', async () => {
    const { token } = await signup();
    const site = (await add(token, { url: 'python.org' })).body.website;
    const r1 = await request(app).post(`/api/websites/${site.id}/run`).set('Authorization', `Bearer ${token}`);
    const r2 = await request(app).post(`/api/websites/${site.id}/run`).set('Authorization', `Bearer ${token}`);
    expect(r1.status).toBe(202);
    expect(r2.status).toBe(200);
    expect(r2.body.run.id).toBe(r1.body.run.id);
    expect(queued.filter((j) => j.name === 'audit-website')).toHaveLength(1);
  });
});

describe('downgrade policy', () => {
  it('Business with 40 sites -> Free keeps the newest active site and pauses the rest', async () => {
    const { user } = await signup('biz@example.com', 'Passw0rd!', 'business');
    const base = Date.now();
    await Website.insertMany(
      Array.from({ length: 40 }, (_, i) => ({
        userId: user.id,
        url: `https://site${i}.example.com/`,
        host: `site${i}.example.com`,
        intervalMin: 15,
        status: 'active',
        createdAt: new Date(base + i * 1000),
      }))
    );
    const res = await applyPlanLimits(user.id, 'free');
    expect(res.paused).toBe(39);
    const active = await Website.find({ userId: user.id, status: 'active' });
    expect(active).toHaveLength(1);
    expect(active[0].host).toBe('site39.example.com');
    expect(await Website.countDocuments({ userId: user.id, intervalMin: { $lt: 1440 } })).toBe(0);
    expect(await Website.countDocuments({ pausedReason: 'plan_limit' })).toBe(39);

    // Upgrade to Pro: plan-paused sites resume up to 10 active
    const up = await applyPlanLimits(user.id, 'pro');
    expect(up.resumed).toBe(9);
    expect(await Website.countDocuments({ userId: user.id, status: 'active' })).toBe(10);
  });

  it('does not resume sites the user paused themselves', async () => {
    const { user } = await signup('u2@example.com', 'Passw0rd!', 'pro');
    await Website.create({ userId: user.id, url: 'https://a.example.com/', host: 'a.example.com', intervalMin: 60, status: 'paused', pausedReason: 'user' });
    const r = await applyPlanLimits(user.id, 'business');
    expect(r.resumed).toBe(0);
  });
});
