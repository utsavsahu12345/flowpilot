import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/flowpilot'),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().default(''),
  // lax when the SPA reaches the API same-site (Vite proxy / Vercel rewrite); none for direct cross-site calls
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  // Number of proxy hops in front of Express (Render = 1, Vercel rewrite -> Render = 2)
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),

  JWT_ACCESS_SECRET: z.string().min(16),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(7),

  RAZORPAY_KEY_ID: z.string().default(''),
  RAZORPAY_KEY_SECRET: z.string().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(''),
  RAZORPAY_PLAN_PRO: z.string().default(''),
  RAZORPAY_PLAN_BUSINESS: z.string().default(''),

  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
  AI_PROVIDER: z.enum(['gemini', 'mock']).default('gemini'),

  PSI_API_KEY: z.string().default(''),

  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  MAIL_FROM: z.string().default('FlowPilot <no-reply@flowpilot.dev>'),

  RUN_WORKER: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  SCHEDULER_TICK: z.string().default('1 minute'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', z.treeifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
