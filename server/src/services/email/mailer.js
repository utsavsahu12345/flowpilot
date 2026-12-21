import nodemailer from 'nodemailer';
import { env, isTest } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

/**
 * Mailer interface: send({ to, subject, text, html }).
 * - SMTP_* set   -> real SMTP (e.g. Mailtrap)
 * - otherwise    -> an Ethereal test inbox is created and the preview URL is logged
 * - Ethereal unreachable / tests -> console log only
 */
let transportPromise;
export const sentMail = []; // used by tests

async function getTransport() {
  if (isTest) return null;
  if (!transportPromise) {
    transportPromise = (async () => {
      if (env.SMTP_HOST) {
        return nodemailer.createTransport({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
        });
      }
      try {
        const account = await nodemailer.createTestAccount();
        logger.info({ user: account.user }, 'Using Ethereal test inbox for email');
        return nodemailer.createTransport({
          host: account.smtp.host,
          port: account.smtp.port,
          secure: account.smtp.secure,
          auth: { user: account.user, pass: account.pass },
        });
      } catch (err) {
        logger.warn({ err: err.message }, 'Ethereal unavailable, email will be console-logged');
        return null;
      }
    })();
  }
  return transportPromise;
}

export async function sendMail(message) {
  const mail = { from: env.MAIL_FROM, ...message };
  sentMail.push(mail);
  const transport = await getTransport();
  if (!transport) {
    logger.info({ to: mail.to, subject: mail.subject, text: mail.text }, '[mock email]');
    return { mocked: true };
  }
  try {
    const info = await transport.sendMail(mail);
    const preview = nodemailer.getTestMessageUrl(info);
    logger.info({ to: mail.to, subject: mail.subject, preview: preview || undefined }, 'Email sent');
    return { previewUrl: preview || null };
  } catch (err) {
    // Email is never allowed to break the calling flow.
    logger.error({ err: err.message, to: mail.to }, 'Email send failed; logging instead');
    logger.info({ to: mail.to, subject: mail.subject, text: mail.text }, '[mock email]');
    return { mocked: true };
  }
}
