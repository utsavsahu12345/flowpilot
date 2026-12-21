/**
 * Creates the reviewer accounts (idempotent: safe to run many times).
 *   admin@flowpilot.dev / Admin@12345   role admin
 *   demo@flowpilot.dev  / Demo@12345    Free plan, use it to test Razorpay checkout
 *   pro@flowpilot.dev   / Pro@12345     complimentary Pro (no Razorpay sub) to see AI suggestions
 */
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { User } from '../src/models/User.js';
import { hashPassword } from '../src/services/auth.service.js';

const accounts = [
  { email: 'admin@flowpilot.dev', password: 'Admin@12345', name: 'Admin', role: 'admin', plan: 'business' },
  { email: 'demo@flowpilot.dev', password: 'Demo@12345', name: 'Demo User', role: 'user', plan: 'free' },
  { email: 'pro@flowpilot.dev', password: 'Pro@12345', name: 'Pro Demo', role: 'user', plan: 'pro' },
];

await connectDb(env.MONGODB_URI);
for (const a of accounts) {
  const passwordHash = await hashPassword(a.password);
  await User.updateOne(
    { email: a.email },
    { $set: { name: a.name, role: a.role, disabled: false, passwordHash }, $setOnInsert: { email: a.email, plan: a.plan } },
    { upsert: true }
  );
  console.log(`seeded ${a.email} / ${a.password} (${a.role}, ${a.plan})`);
}
await disconnectDb();
