import { rateLimit } from 'express-rate-limit';
import { isTest } from '../config/env.js';

const make = (windowMs, limit) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => isTest,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down.' } },
  });

export const authLimiter = make(15 * 60 * 1000, 30);
export const sensitiveLimiter = make(60 * 60 * 1000, 5); // forgot-password
export const apiLimiter = make(60 * 1000, 120);
