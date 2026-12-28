import { Queue } from 'bullmq';
import { getBullMQConnectionOptions, isRedisReady } from '../config/redis.js';
import { ESCALATION_LEVELS, QUEUE_NAMES } from '../utils/constants.js';
import logger from '../utils/logger.js';

let emailQueue = null;
let escalationQueue = null;

function createQueueOptions() {
  return {
    connection: getBullMQConnectionOptions(),
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 5000,
      },
      removeOnComplete: 500,
      removeOnFail: 1000,
    },
  };
}

export function getEmailQueue() {
  if (!emailQueue) {
    emailQueue = new Queue(QUEUE_NAMES.EMAIL, createQueueOptions());
    emailQueue.on('error', (err) => {
      logger.warn('Email queue error', { error: err.message });
    });
  }
  return emailQueue;
}

export function getEscalationQueue() {
  if (!escalationQueue) {
    escalationQueue = new Queue(QUEUE_NAMES.ESCALATION, createQueueOptions());
    escalationQueue.on('error', (err) => {
      logger.warn('Escalation queue error', { error: err.message });
    });
  }
  return escalationQueue;
}

export function buildEscalationJobId(issueId, level) {
  return `escalate-${issueId}-${String(level).toLowerCase()}`;
}

export async function enqueueEmailJob(type, payload, options = {}) {
  if (!isRedisReady()) {
    logger.warn('Skipping BullMQ email enqueue because Redis is not connected', {
      type,
      issueId: payload?.issueId,
      reason: 'REDIS_UNAVAILABLE',
      requiresManualNotificationRetry: true,
    });
    return null;
  }

  try {
    const queue = getEmailQueue();
    const jobOptions = options?.jobId ? { jobId: String(options.jobId) } : undefined;
    const job = await queue.add(type, { type, payload }, jobOptions);
    return job.id;
  } catch (err) {
    logger.error('Failed to enqueue email job', {
      type,
      issueId: payload?.issueId,
      reason: 'QUEUE_ADD_ERROR',
      requiresManualNotificationRetry: true,
      error: err?.message,
    });
    return null;
  }
}

/**
 * Schedule sequential middle-level (after D seconds) and top-level (after 2*D seconds) escalations.
 * @param {string} issueId
 * @param {number} durationSeconds
 */
export async function scheduleEscalationJobs(issueId, durationSeconds) {
  const seconds = Number(durationSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return { scheduled: false, reason: 'NO_VALID_DURATION' };
  }

  if (!isRedisReady()) {
    logger.warn('Skipping BullMQ escalation scheduling because Redis is not connected', {
      issueId,
      durationSeconds: seconds,
    });
    return { scheduled: false, reason: 'REDIS_UNAVAILABLE' };
  }

  const delayMiddleMs = Math.round(seconds * 1000);
  const delayTopMs = Math.round(seconds * 2 * 1000);

  try {
    const queue = getEscalationQueue();
    const middleJobId = buildEscalationJobId(issueId, ESCALATION_LEVELS.MIDDLE);
    const topJobId = buildEscalationJobId(issueId, ESCALATION_LEVELS.TOP);

    await queue.add(
      'escalate-middle',
      { issueId, level: ESCALATION_LEVELS.MIDDLE },
      { jobId: middleJobId, delay: delayMiddleMs }
    );

    await queue.add(
      'escalate-top',
      { issueId, level: ESCALATION_LEVELS.TOP },
      { jobId: topJobId, delay: delayTopMs }
    );

    logger.info('Scheduled sequential escalation jobs', {
      issueId,
      middleDelayMs: delayMiddleMs,
      topDelayMs: delayTopMs,
    });

    return {
      scheduled: true,
      middleJobId,
      topJobId,
      intervalSeconds: seconds,
    };
  } catch (err) {
    logger.error('Failed to schedule BullMQ escalation jobs', {
      issueId,
      error: err.message,
    });
    return { scheduled: false, reason: 'QUEUE_ERROR' };
  }
}

export async function cancelEscalationJobs(issueId) {
  if (!isRedisReady()) {
    return { cancelled: [], skipped: true };
  }

  const queue = getEscalationQueue();
  const levels = [ESCALATION_LEVELS.MIDDLE, ESCALATION_LEVELS.TOP];
  const cancelled = [];

  for (const level of levels) {
    const jobId = buildEscalationJobId(issueId, level);
    try {
      const job = await queue.getJob(jobId);
      if (job) {
        const state = await job.getState();
        if (state === 'delayed' || state === 'waiting' || state === 'paused') {
          await job.remove();
          cancelled.push(jobId);
        }
      }
    } catch (err) {
      logger.warn('Could not remove escalation job', {
        issueId,
        jobId,
        error: err.message,
      });
    }
  }

  if (cancelled.length > 0) {
    logger.info('Cancelled pending escalation jobs', { issueId, cancelled });
  }

  return { cancelled, skipped: false };
}

export async function closeQueues() {
  const closings = [];
  if (emailQueue) {
    closings.push(emailQueue.close());
    emailQueue = null;
  }
  if (escalationQueue) {
    closings.push(escalationQueue.close());
    escalationQueue = null;
  }
  await Promise.allSettled(closings);
}
