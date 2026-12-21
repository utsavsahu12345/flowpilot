import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { forbidden, unauthorized } from '../utils/httpError.js';

/**
 * Verifies the Bearer access token and loads the user fresh from the DB on every request,
 * so a disabled account or a plan change takes effect immediately (no stale JWT claims).
 */
export async function requireAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(unauthorized());

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN';
    return next(unauthorized('Invalid or expired access token', code));
  }

  const user = await User.findById(payload.sub);
  if (!user) return next(unauthorized());
  if (user.disabled) return next(unauthorized('This account has been disabled', 'ACCOUNT_DISABLED'));
  req.user = user;
  next();
}

export const requireRole = (role) => (req, _res, next) => {
  if (!req.user || req.user.role !== role) return next(forbidden());
  next();
};
