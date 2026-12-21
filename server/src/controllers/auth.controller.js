import { env, isProd } from '../config/env.js';
import * as auth from '../services/auth.service.js';
import { publicPlans } from '../config/plans.js';

export const REFRESH_COOKIE = 'fp_rt';

// The SPA reaches the API same-site (Vite proxy in dev, Vercel rewrite in prod), so the refresh
// cookie can stay SameSite=Lax. It is httpOnly, Secure in production, and scoped to /api/auth.
const cookieOptions = (expires) => ({
  httpOnly: true,
  secure: isProd || env.COOKIE_SAMESITE === 'none',
  sameSite: env.COOKIE_SAMESITE,
  path: '/api/auth',
  expires,
});

function sendSession(res, session, status = 200) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, cookieOptions(session.refreshExpiresAt));
  res.status(status).json({ user: session.user, accessToken: session.accessToken });
}

const meta = (req) => ({ userAgent: req.get('user-agent') });

export async function register(req, res) {
  sendSession(res, await auth.register(req.body, meta(req)), 201);
}

export async function login(req, res) {
  sendSession(res, await auth.login(req.body, meta(req)));
}

export async function refresh(req, res) {
  try {
    sendSession(res, await auth.rotateRefreshToken(req.cookies?.[REFRESH_COOKIE], meta(req)));
  } catch (err) {
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
    throw err;
  }
}

export async function logout(req, res) {
  await auth.logout(req.cookies?.[REFRESH_COOKIE]);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
}

export async function forgotPassword(req, res) {
  await auth.requestPasswordReset(req.body.email);
  res.json({ message: 'If an account exists for that email, a reset link has been sent.' });
}

export async function resetPassword(req, res) {
  await auth.resetPassword(req.body.token, req.body.password);
  res.json({ message: 'Password updated. Please log in again.' });
}

export async function me(req, res) {
  res.json({ user: req.user.toPublic(), plans: publicPlans(), billingEnabled: Boolean(env.STRIPE_SECRET_KEY) });
}
