import { User } from '../models/User.js';
import { Website } from '../models/Website.js';
import { revokeAllForUser } from './auth.service.js';
import { badRequest, notFound } from '../utils/httpError.js';

export async function listUsers({ page = 1, limit = 20, q } = {}) {
  const filter = {};
  if (q) filter.email = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    User.countDocuments(filter),
  ]);
  const counts = await Website.aggregate([
    { $match: { userId: { $in: users.map((u) => u._id) } } },
    { $group: { _id: '$userId', n: { $sum: 1 } } },
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  return {
    users: users.map((u) => ({ ...u.toPublic(), websiteCount: byId.get(String(u._id)) || 0 })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
}

/** Disabling revokes every refresh token, and requireAuth rejects the next access-token request. */
export async function setDisabled(adminUser, userId, disabled) {
  if (String(adminUser._id) === String(userId)) throw badRequest('You cannot disable your own account', 'SELF_DISABLE');
  const user = await User.findById(userId);
  if (!user) throw notFound('User not found');
  user.disabled = disabled;
  await user.save();
  if (disabled) await revokeAllForUser(user._id);
  return user.toPublic();
}
