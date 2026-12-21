import { z } from 'zod';
import { INTERVALS } from '../config/plans.js';

const email = z.string().trim().toLowerCase().pipe(z.email({ message: 'Enter a valid email address' })).pipe(z.string().max(254));
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

export const registerSchema = z.object({ email, password, name: z.string().trim().max(80).optional() });
export const loginSchema = z.object({ email, password: z.string().min(1, 'Password is required').max(128) });
export const forgotSchema = z.object({ email });
export const resetSchema = z.object({ token: z.string().min(20).max(200), password });

const interval = z.coerce
  .number()
  .int()
  .refine((v) => INTERVALS.includes(v), { message: `Interval must be one of ${INTERVALS.join(', ')} minutes` });

export const createWebsiteSchema = z.object({
  url: z.string().trim().min(3, 'Enter a website URL').max(2048),
  name: z.string().trim().max(80).optional(),
  intervalMin: interval.optional(),
});
export const updateWebsiteSchema = z
  .object({ name: z.string().trim().max(80).optional(), intervalMin: interval.optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export const statusSchema = z.object({ active: z.boolean() });

export const checkoutSchema = z.object({ plan: z.enum(['pro', 'business']) });
export const verifySchema = z.object({
  razorpay_payment_id: z.string().startsWith('pay_').max(100),
  razorpay_subscription_id: z.string().startsWith('sub_').max(100),
  razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/, 'Invalid signature'),
});
export const cancelSchema = z.object({ atPeriodEnd: z.boolean().default(true) });
export const disableSchema = z.object({ disabled: z.boolean() });
