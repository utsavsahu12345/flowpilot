import request from 'supertest';
import { app, setupDb, teardownDb, clearDb, signup } from './helpers.js';
import { sentMail } from '../src/services/email/mailer.js';
import { User } from '../src/models/User.js';

beforeAll(setupDb);
afterAll(teardownDb);
beforeEach(clearDb);

describe('auth', () => {
  it('registers with a hashed password and sets an httpOnly refresh cookie', async () => {
    const { res, cookie } = await signup('a@example.com', 'Passw0rd!');
    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user.plan).toBe('free');
    expect(cookie).toMatch(/HttpOnly/i);
    const u = await User.findOne({ email: 'a@example.com' }).select('+passwordHash');
    expect(u.passwordHash).not.toContain('Passw0rd!');
    expect(u.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });

  it('rejects weak passwords and duplicate emails', async () => {
    const weak = await request(app).post('/api/auth/register').send({ email: 'b@example.com', password: 'short' });
    expect(weak.status).toBe(400);
    await signup('b@example.com');
    const dup = await request(app).post('/api/auth/register').send({ email: 'B@example.com', password: 'Passw0rd!' });
    expect(dup.status).toBe(409);
  });

  it('logs in and rejects wrong passwords with the same message', async () => {
    await signup('c@example.com', 'Passw0rd!');
    const ok = await request(app).post('/api/auth/login').send({ email: 'c@example.com', password: 'Passw0rd!' });
    expect(ok.status).toBe(200);
    const bad = await request(app).post('/api/auth/login').send({ email: 'c@example.com', password: 'nope1234' });
    const missing = await request(app).post('/api/auth/login').send({ email: 'zz@example.com', password: 'nope1234' });
    expect(bad.status).toBe(401);
    expect(missing.body.error.message).toBe(bad.body.error.message);
  });

  it('rotates refresh tokens and detects reuse of an old one (revokes the family)', async () => {
    const { cookie: first } = await signup('d@example.com');
    const r1 = await request(app).post('/api/auth/refresh').set('Cookie', first);
    expect(r1.status).toBe(200);
    const second = r1.headers['set-cookie'].find((c) => c.startsWith('fp_rt='));
    expect(second).not.toEqual(first);

    // Replaying the first (already rotated) token = theft signal
    const replay = await request(app).post('/api/auth/refresh').set('Cookie', first);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_REUSED');

    // ...which also kills the legitimate newer token from the same family
    const after = await request(app).post('/api/auth/refresh').set('Cookie', second);
    expect(after.status).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const { cookie } = await signup('e@example.com');
    const out = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(out.status).toBe(204);
    const r = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(r.status).toBe(401);
  });

  it('password reset token is time-limited and single-use', async () => {
    const { cookie } = await signup('f@example.com', 'Passw0rd!');
    sentMail.length = 0;
    const fp = await request(app).post('/api/auth/forgot-password').send({ email: 'f@example.com' });
    expect(fp.status).toBe(200);
    const unknown = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(unknown.body.message).toBe(fp.body.message); // no account enumeration

    const token = sentMail.at(-1).text.match(/token=([\w-]+)/)[1];
    const r1 = await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd!' });
    expect(r1.status).toBe(200);
    const r2 = await request(app).post('/api/auth/reset-password').send({ token, password: 'Another1pass' });
    expect(r2.status).toBe(400);

    // old sessions are revoked, new password works
    expect((await request(app).post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email: 'f@example.com', password: 'NewPassw0rd!' });
    expect(login.status).toBe(200);
  });

  it('expired reset tokens are rejected', async () => {
    await signup('g@example.com');
    sentMail.length = 0;
    await request(app).post('/api/auth/forgot-password').send({ email: 'g@example.com' });
    const token = sentMail.at(-1).text.match(/token=([\w-]+)/)[1];
    const { PasswordReset } = await import('../src/models/PasswordReset.js');
    await PasswordReset.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const r = await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd!' });
    expect(r.status).toBe(400);
  });
});

describe('admin', () => {
  it('only admins can list users; disabling blocks the user immediately', async () => {
    const victim = await signup('victim@example.com');
    const admin = await signup('admin@example.com');
    await User.updateOne({ email: 'admin@example.com' }, { $set: { role: 'admin' } });

    const forbidden = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${victim.token}`);
    expect(forbidden.status).toBe(403);

    const list = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${admin.token}`);
    expect(list.status).toBe(200);
    expect(list.body.users).toHaveLength(2);

    const dis = await request(app)
      .patch(`/api/admin/users/${victim.user.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ disabled: true });
    expect(dis.status).toBe(200);

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${victim.token}`);
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('ACCOUNT_DISABLED');
    expect((await request(app).post('/api/auth/refresh').set('Cookie', victim.cookie)).status).toBe(401);
  });
});
