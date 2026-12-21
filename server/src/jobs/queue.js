/**
 * Thin queue abstraction so services do not depend on Agenda directly (and tests can
 * swap in an in-memory driver). enqueue(name, data, { priority, runAt }).
 */
let driver = null;

export function setQueueDriver(d) {
  driver = d;
}

export async function enqueue(name, data, opts = {}) {
  if (!driver) throw new Error('Queue driver not initialised');
  return driver.enqueue(name, data, opts);
}

export const JOB = {
  TICK: 'scheduler-tick',
  AUDIT: 'audit-website',
  AI: 'ai-suggest',
};
