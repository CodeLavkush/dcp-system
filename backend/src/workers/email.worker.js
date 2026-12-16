import { Worker } from 'bullmq';
import { getBullMQConnectionOptions } from '../config/redis.js';
import { QUEUE_NAMES } from '../utils/constants.js';
import logger from '../utils/logger.js';
import {
  sendAdminNoWorkerEmail,
  sendAdminWorkerRejectedEmail,
  sendWorkerAssignedEmail,
} from '../services/email.service.js';

export async function processEmailJob(job, deps = {}) {
  const emailSvc = deps.emailService || {
    sendWorkerAssignedEmail,
    sendAdminNoWorkerEmail,
    sendAdminWorkerRejectedEmail,
  };

  const { type, payload } = job.data || {};
  switch (type) {
    case 'WORKER_ASSIGNED':
      return emailSvc.sendWorkerAssignedEmail(payload);
    case 'NO_WORKER_AVAILABLE_ADMIN':
      return emailSvc.sendAdminNoWorkerEmail(payload);
    case 'WORKER_REJECTED_ADMIN':
      return emailSvc.sendAdminWorkerRejectedEmail(payload);
    default:
      logger.warn('Unknown email job type received', { jobId: job.id, type });
      return { skipped: true, reason: 'UNKNOWN_JOB_TYPE' };
  }
}

export function startEmailWorker() {
  const worker = new Worker(QUEUE_NAMES.EMAIL, (job) => processEmailJob(job), {
    connection: getBullMQConnectionOptions(),
    concurrency: 5,
  });

  worker.on('completed', (job) => {
    logger.debug('Email job completed', { jobId: job.id, name: job.name });
  });

  worker.on('failed', (job, err) => {
    logger.error('Email job failed', {
      jobId: job?.id,
      name: job?.name,
      error: err.message,
    });
  });

  return worker;
}
