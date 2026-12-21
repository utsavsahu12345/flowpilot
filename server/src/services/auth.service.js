import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { PasswordReset } from '../models/PasswordReset.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { badRequest, conflict, unauthorized } from '../utils/httpError.js';
import { sendMail } from './email/mailer.js';
import { logger } from '../utils/logger.js';

const BCRYPT_COST = 12;
const RESET_TTL_MS = 30 * 60 * 1000;
// Real hash of a random value, used to keep login timing similar when the email is unknown.
const DUMMY_HASH = bcrypt.hashSync(randomToken(16), 10);

export const hashPassword = (pw) => bcrypt.hash(pw, BCRYPT_COST);

function signAccessToken(user) {
  return jwt.sign({ sub: user._id.toString(), role: user.role }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.ACCESS_TOKEN_TTL,
    algorithm: 'HS256',
  });
}

async function createRefreshToken(userId, familyId, userAgent) {
  const raw = randomToken(48);
  const doc = await RefreshToken.create({
    userId,
    tokenHash: sha256(raw),
    familyId: familyId || randomToken(16),
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
    userAgent: userAgent?.slice(0, 200),
  });
  return { raw, doc };
}

async function issueSession(user, { familyId, userAgent } = {}) {
  const { raw, doc } = await createRefreshToken(user._id, familyId, userAgent);
  return {
    user: user.toPublic(),
    accessToken: signAccessToken(user),
    refreshToken: raw,
    refreshExpiresAt: doc.expiresAt,
  };
}

export async function register({ email, password, name }, meta = {}) {
  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) throw conflict('An account with this email already exists', 'EMAIL_TAKEN');
  const user = await User.create({ email, name, passwordHash: await hashPassword(password) });
  return issueSession(user, meta);
}

export async function login({ email, password }, meta = {}) {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  // Compare against a dummy hash when the user is missing to keep timing similar.
  const hash = user?.passwordHash || DUMMY_HASH;
  const ok = await bcrypt.compare(password, hash);
  if (!user || !ok) throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  if (user.disabled) throw unauthorized('This account has been disabled', 'ACCOUNT_DISABLED');
  return issueSession(user, meta);
}

/**
 * Refresh-token rotation with reuse detection.
 * - Every refresh token is single-use: using it revokes it and issues a new one in the same family.
 * - Presenting an already-revoked token means it was stolen or replayed: the whole family
 *   (every device session descended from that login) is revoked.
 */
export async function rotateRefreshToken(rawToken, meta = {}) {
  if (!rawToken) throw unauthorized('Missing refresh token', 'NO_REFRESH_TOKEN');
  const tokenHash = sha256(rawToken);
  const existing = await RefreshToken.findOne({ tokenHash });
  if (!existing) throw unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');

  if (existing.revokedAt) {
    await RefreshToken.updateMany(
      { familyId: existing.familyId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    logger.warn({ userId: existing.userId, familyId: existing.familyId }, 'Refresh token reuse detected');
    throw unauthorized('Refresh token reuse detected; please log in again', 'REFRESH_REUSED');
  }
  if (existing.expiresAt < new Date()) throw unauthorized('Refresh token expired', 'REFRESH_EXPIRED');

  const user = await User.findById(existing.userId);
  if (!user || user.disabled) throw unauthorized('Account unavailable', 'ACCOUNT_DISABLED');

  const { raw, doc } = await createRefreshToken(user._id, existing.familyId, meta.userAgent);
  // Atomic claim: only one concurrent request can rotate a given token.
  const claimed = await RefreshToken.findOneAndUpdate(
    { _id: existing._id, revokedAt: null },
    { $set: { revokedAt: new Date(), replacedByHash: doc.tokenHash } }
  );
  if (!claimed) {
    await RefreshToken.deleteOne({ _id: doc._id });
    throw unauthorized('Refresh token already used', 'REFRESH_REUSED');
  }
  return {
    user: user.toPublic(),
    accessToken: signAccessToken(user),
    refreshToken: raw,
    refreshExpiresAt: doc.expiresAt,
  };
}

export async function logout(rawToken) {
  if (!rawToken) return;
  await RefreshToken.updateOne(
    { tokenHash: sha256(rawToken), revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
}

export async function revokeAllForUser(userId) {
  await RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

/** Always resolves the same way so the endpoint cannot be used to discover accounts. */
export async function requestPasswordReset(email) {
  const user = await User.findOne({ email: email.toLowerCase() });
  if (!user || user.disabled) return;
  // Invalidate older unused tokens so only the newest link works.
  await PasswordReset.updateMany({ userId: user._id, usedAt: null }, { $set: { usedAt: new Date() } });
  const raw = randomToken(32);
  await PasswordReset.create({
    userId: user._id,
    tokenHash: sha256(raw),
    expiresAt: new Date(Date.now() + RESET_TTL_MS),
  });
  const link = `${env.CLIENT_URL}/reset-password?token=${raw}`;
  await sendMail({
    to: user.email,
    subject: 'Reset your FlowPilot password',
    text: `Someone asked to reset your FlowPilot password.\n\nOpen this link within 30 minutes:\n${link}\n\nIf this wasn't you, ignore this email.`,
    html: `<p>Someone asked to reset your FlowPilot password.</p><p><a href="${link}">Reset password</a> (valid for 30 minutes, single use)</p><p>If this wasn't you, ignore this email.</p>`,
  });
}

export async function resetPassword(rawToken, newPassword) {
  // Atomically mark the token used: a second request with the same token finds nothing.
  const reset = await PasswordReset.findOneAndUpdate(
    { tokenHash: sha256(rawToken), usedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { usedAt: new Date() } }
  );
  if (!reset) throw badRequest('This reset link is invalid, expired or already used', 'INVALID_RESET_TOKEN');
  await User.updateOne({ _id: reset.userId }, { $set: { passwordHash: await hashPassword(newPassword) } });
  await revokeAllForUser(reset.userId);
}
