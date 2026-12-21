import { Agenda } from 'agenda';
import { MongoBackend } from '@agendajs/mongo-backend';
import { env } from '../config/env.js';
import { setQueueDriver, JOB } from './queue.js';
import { scheduleDueRuns, recoverStuckRuns, executeAudit, executeAi } from '../services/run.service.js';
import { logger } from '../utils/logger.js';

let agenda;

export function getAgenda() {
  if (!agenda) {
    agenda = new Agenda({
      backend: new MongoBackend({ address: env.MONGODB_URI, collection: 'agendaJobs' }),
      name: `flowpilot-${process.pid}`,
      processEvery: '5 seconds',
      maxConcurrency: 10,
      defaultConcurrency: 4,
      defaultLockLifetime: 6 * 60 * 1000,
      removeOnComplete: true,
    });
    agenda.on('error', (err) => logger.error({ err: err.message }, 'agenda error'));
  }
  return agenda;
}

/** Wires the service-level queue to Agenda (used by API and worker processes). */
export async function initQueue() {
  const a = getAgenda();
  await a.ready;
  setQueueDriver({
    async enqueue(name, data, { priority = 'normal', runAt } = {}) {
      const job = a.create(name, data).priority(priority);
      if (runAt) job.schedule(runAt);
      else job.schedule(new Date());
      await job.save();
      return job;
    },
  });
  return a;
}

/** Starts processing jobs. Handlers never throw: run.service catches and records every failure. */
export async function startWorker() {
  const a = await initQueue();

  a.define(
    JOB.TICK,
    async () => {
      const scheduled = await scheduleDueRuns();
      const recovered = await recoverStuckRuns();
      if (scheduled.created || recovered.audits || recovered.ai) logger.info({ scheduled, recovered }, 'scheduler tick');
    },
    { concurrency: 1, lockLifetime: 2 * 60 * 1000 }
  );

  a.define(
    JOB.AUDIT,
    async (job) => {
      const result = await executeAudit(job.attrs.data.runId);
      logger.info({ runId: job.attrs.data.runId, ...result }, 'audit job finished');
    },
    { concurrency: 4, lockLifetime: 6 * 60 * 1000 }
  );

  a.define(
    JOB.AI,
    async (job) => {
      const result = await executeAi(job.attrs.data.runId);
      logger.info({ runId: job.attrs.data.runId, ...result }, 'ai job finished');
    },
    { concurrency: 2, lockLifetime: 3 * 60 * 1000 }
  );

  a.on('fail', (err, job) => logger.error({ job: job.attrs.name, err: err.message }, 'job failed unexpectedly'));

  await a.start();
  // every() upserts a single recurring job by name, so multiple workers don't duplicate it.
  await a.every(env.SCHEDULER_TICK, JOB.TICK);
  logger.info('Agenda worker started');
  return a;
}

export async function stopWorker() {
  if (agenda) await agenda.drain(20000).catch(() => agenda.stop());
}
