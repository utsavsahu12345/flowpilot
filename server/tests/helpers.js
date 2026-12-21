import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { setQueueDriver } from '../src/jobs/queue.js';
import { setUrlValidator } from '../src/services/website.service.js';
import { User } from '../src/models/User.js';

let mongod;
export const queued = [];

export async function setupDb() {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  setQueueDriver({ enqueue: async (name, data, opts) => queued.push({ name, data, opts }) });
  // Unit/API tests must not hit the network: fake a "live" site check.
  setUrlValidator(async (url) => {
    const host = new URL(/^https?:\/\//.test(url) ? url : `https://${url}`).hostname;
    if (host.includes('does-not-exist')) {
      const { unprocessable } = await import('../src/utils/httpError.js');
      throw unprocessable(`The domain "${host}" does not exist (DNS lookup failed)`, 'DOMAIN_NOT_FOUND');
    }
    return { url: `https://${host}/`, host, status: 200, warning: null };
  });
}

export async function teardownDb() {
  await mongoose.disconnect();
  await mongod?.stop();
}

export async function clearDb() {
  queued.length = 0;
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}

export const app = createApp();

export async function signup(email = 'user@example.com', password = 'Passw0rd!', plan) {
  const res = await request(app).post('/api/auth/register').send({ email, password });
  if (plan) await User.updateOne({ email }, { $set: { plan } });
  const cookie = res.headers['set-cookie']?.find((c) => c.startsWith('fp_rt='));
  return { token: res.body.accessToken, cookie, user: res.body.user, res };
}
