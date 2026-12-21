import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { router } from './routes/index.js';
import { webhook } from './controllers/billing.controller.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { logger } from './utils/logger.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY); // correct client IP for rate limits behind Render/Vercel
  app.disable('x-powered-by');

  app.use(helmet());
  const origins = [env.CLIENT_URL, ...env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)];
  app.use(cors({ origin: origins, credentials: true }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));

  // Stripe needs the exact raw bytes to verify the signature: mount before express.json().
  app.post('/api/billing/webhook', express.raw({ type: 'application/json', limit: '1mb' }), webhook);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api', apiLimiter, router);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
