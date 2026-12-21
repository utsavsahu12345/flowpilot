import { Router } from 'express';
import mongoose from 'mongoose';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { authLimiter, sensitiveLimiter } from '../middleware/rateLimit.js';
import * as authC from '../controllers/auth.controller.js';
import * as siteC from '../controllers/website.controller.js';
import * as billC from '../controllers/billing.controller.js';
import * as adminC from '../controllers/admin.controller.js';
import * as s from './schemas.js';

export const router = Router();

router.get('/health', (_req, res) => {
  res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'up' : 'down', time: new Date().toISOString() });
});

// Auth
router.post('/auth/register', authLimiter, validate(s.registerSchema), authC.register);
router.post('/auth/login', authLimiter, validate(s.loginSchema), authC.login);
router.post('/auth/refresh', authLimiter, authC.refresh);
router.post('/auth/logout', authC.logout);
router.post('/auth/forgot-password', sensitiveLimiter, validate(s.forgotSchema), authC.forgotPassword);
router.post('/auth/reset-password', authLimiter, validate(s.resetSchema), authC.resetPassword);
router.get('/auth/me', requireAuth, authC.me);

// Billing (webhook is mounted separately in app.js with a raw body parser)
router.get('/billing/plans', billC.plans);
router.post('/billing/checkout', requireAuth, validate(s.checkoutSchema), billC.checkout);
router.post('/billing/verify', requireAuth, validate(s.verifySchema), billC.verify);
router.post('/billing/change-plan', requireAuth, validate(s.checkoutSchema), billC.changePlan);
router.post('/billing/cancel', requireAuth, validate(s.cancelSchema), billC.cancel);

// Websites + runs
router.get('/websites', requireAuth, siteC.list);
router.post('/websites', requireAuth, validate(s.createWebsiteSchema), siteC.create);
router.get('/websites/:id', requireAuth, siteC.get);
router.patch('/websites/:id', requireAuth, validate(s.updateWebsiteSchema), siteC.update);
router.post('/websites/:id/status', requireAuth, validate(s.statusSchema), siteC.setStatus);
router.delete('/websites/:id', requireAuth, siteC.remove);
router.post('/websites/:id/run', requireAuth, siteC.runNow);
router.get('/websites/:id/runs', requireAuth, siteC.listRuns);
router.get('/runs/:runId', requireAuth, siteC.getRun);
router.post('/runs/:runId/ai', requireAuth, siteC.retryAi);

// Admin
router.get('/admin/users', requireAuth, requireRole('admin'), adminC.listUsers);
router.patch('/admin/users/:id', requireAuth, requireRole('admin'), validate(s.disableSchema), adminC.setDisabled);
