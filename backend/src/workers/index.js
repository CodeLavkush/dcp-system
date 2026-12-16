import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDB, disconnectDB } from '../db/index.js';
import { connectRedis, disconnectRedis } from '../config/redis.js';
import logger from '../utils/logger.js';
import { startEmailWorker } from './email.worker.js';
import { startEscalationWorker } from './escalation.worker.js';

let activeWorkers = [];

export function startWorkers() {
  if (activeWorkers.length > 0) {
    return activeWorkers;
  }
  const emailWorker = startEmailWorker();
  const escalationWorker = startEscalationWorker();
  activeWorkers = [emailWorker, escalationWorker];
  logger.info('BullMQ email and escalation workers started');
  return activeWorkers;
}

export async function stopWorkers() {
  if (activeWorkers.length === 0) {
    return;
  }
  const toClose = activeWorkers;
  activeWorkers = [];
  await Promise.allSettled(toClose.map((worker) => worker.close()));
  logger.info('BullMQ workers stopped');
}

async function runStandalone() {
  await connectDB();
  await connectRedis();
  startWorkers();

  const shutdown = async (signal) => {
    logger.info(`Worker process shutting down on ${signal}`);
    await stopWorkers();
    await disconnectRedis();
    await disconnectDB();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

const isDirectEntry =
  Boolean(process.argv[1]) &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isDirectEntry) {
  runStandalone().catch((err) => {
    logger.error('Failed to start standalone worker process', { error: err.message });
    process.exit(1);
  });
}
