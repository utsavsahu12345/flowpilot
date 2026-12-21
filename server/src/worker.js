import { env } from './config/env.js';
import { connectDb } from './config/db.js';
import { startWorker, stopWorker } from './jobs/agenda.js';
import { logger } from './utils/logger.js';

// Standalone worker process: `npm run worker`. Scale horizontally by running more of these.
await connectDb(env.MONGODB_URI);
await startWorker();

const shutdown = async (sig) => {
  logger.info({ sig }, 'worker shutting down');
  await stopWorker();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
