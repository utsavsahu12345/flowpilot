import { env } from './config/env.js';
import { connectDb } from './config/db.js';
import { createApp } from './app.js';
import { initQueue, startWorker, stopWorker } from './jobs/agenda.js';
import { logger } from './utils/logger.js';

await connectDb(env.MONGODB_URI);
// The API only enqueues jobs. With RUN_WORKER=true (default, handy on one free Render
// instance) the same process also processes them; otherwise run `npm run worker` separately.
if (env.RUN_WORKER) await startWorker();
else await initQueue();

const server = createApp().listen(env.PORT, () => logger.info(`API listening on :${env.PORT}`));

const shutdown = async (sig) => {
  logger.info({ sig }, 'shutting down');
  server.close();
  await stopWorker();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
