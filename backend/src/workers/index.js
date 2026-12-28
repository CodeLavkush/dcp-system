import path from 'node:path';
import { fileURLToPath } from 'node:url';
import env, { validateWorkerStartupConfig } from '../config/env.js';
import { connectDB, disconnectDB } from '../db/index.js';
import { connectRedis, disconnectRedis } from '../config/redis.js';
import * as issueMetadata from '../services/issueMetadata.service.js';
import * as storageService from '../services/storage.service.js';
import logger from '../utils/logger.js';
import { startEmailWorker } from './email.worker.js';
import { startEscalationWorker } from './escalation.worker.js';

let activeWorkers = [];
let uploadCleanupTimer = null;

export async function runUploadCleanupSweep(options = {}) {
  const metaSvc = options.metadataService || issueMetadata;
  const storSvc = options.storageService || storageService;
  const appEnv = options.env || env;
  if (!options.storageService && !appEnv?.HAS_SUPABASE_CONFIG) {
    return {
      deleted: 0,
      skipped: 0,
      abortedReason: 'SUPABASE_NOT_CONFIGURED',
    };
  }
  try {
    return await metaSvc.cleanupExpiredUploads({
      storageService: storSvc,
      env: appEnv,
      nowMs: options.nowMs,
      batchSize: options.batchSize,
    });
  } catch (err) {
    logger.warn('Periodic expired upload cleanup sweep failed cleanly', {
      error: err?.message,
    });
    return { deleted: 0, skipped: 0, abortedReason: 'ERROR' };
  }
}

export function startWorkers(options = {}) {
  const appEnv = options.env || env;
  validateWorkerStartupConfig(appEnv);

  if (activeWorkers.length > 0) {
    return activeWorkers;
  }
  if (!appEnv?.HAS_SUPABASE_CONFIG) {
    logger.warn(
      'Supabase Storage is not configured; periodic expired upload cleanup will wait until SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET are set'
    );
  }
  const emailStarter = options.startEmailWorker || startEmailWorker;
  const escalationStarter = options.startEscalationWorker || startEscalationWorker;
  const emailWorker = emailStarter({ env: appEnv });
  const escalationWorker = escalationStarter({ env: appEnv });
  activeWorkers = [emailWorker, escalationWorker];

  const intervalMs =
    options.cleanupIntervalMs ?? appEnv.UPLOAD_CLEANUP_INTERVAL_MS ?? 300000;
  if (!uploadCleanupTimer && intervalMs > 0) {
    uploadCleanupTimer = setInterval(() => {
      runUploadCleanupSweep();
    }, intervalMs);
    if (typeof uploadCleanupTimer.unref === 'function') {
      uploadCleanupTimer.unref();
    }
  }

  logger.info('BullMQ email and escalation workers started');
  return activeWorkers;
}

export async function stopWorkers() {
  if (uploadCleanupTimer) {
    clearInterval(uploadCleanupTimer);
    uploadCleanupTimer = null;
  }
  if (activeWorkers.length === 0) {
    return;
  }
  const toClose = activeWorkers;
  activeWorkers = [];
  await Promise.allSettled(toClose.map((worker) => worker.close()));
  logger.info('BullMQ workers stopped');
}

async function runStandalone() {
  validateWorkerStartupConfig(env);
  await connectDB();
  await connectRedis();
  startWorkers({ env });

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
