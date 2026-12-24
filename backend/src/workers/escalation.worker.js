import { Worker } from 'bullmq';
import env from '../config/env.js';
import prismaClient from '../db/index.js';
import { getBullMQConnectionOptions } from '../config/redis.js';
import { ESCALATION_LEVELS, QUEUE_NAMES } from '../utils/constants.js';
import logger from '../utils/logger.js';
import {
  claimEscalationLevel,
  markEscalationCompleted,
  releaseEscalationClaim,
} from '../services/issueMetadata.service.js';
import {
  resolveAdminEmail,
  sendAdminEscalatedNoticeEmail,
  sendEscalationEmail,
} from '../services/email.service.js';

export async function processEscalationJob(job, deps = {}) {
  const db = deps.prisma || prismaClient;
  const metadataSvc = deps.metadataService || {
    claimEscalationLevel,
    releaseEscalationClaim,
    markEscalationCompleted,
  };
  const sendEmail = deps.sendEscalationEmail || sendEscalationEmail;

  const { issueId, level } = job.data || {};
  if (!issueId || !Object.values(ESCALATION_LEVELS).includes(level)) {
    logger.warn('Invalid escalation job payload', { jobId: job.id, data: job.data });
    return { skipped: true, reason: 'INVALID_PAYLOAD' };
  }

  // PostgreSQL is always the source of truth for complaint status.
  const issue = await db.issue.findUnique({
    where: { id: issueId },
    include: {
      room: {
        include: {
          admin: {
            include: {
              escalation_config: true,
            },
          },
        },
      },
      student: true,
      worker: true,
    },
  });

  if (!issue) {
    logger.info('Skipping escalation: issue not found in PostgreSQL', {
      issueId,
      level,
    });
    return { skipped: true, reason: 'ISSUE_NOT_FOUND' };
  }

  if (issue.status !== 'REVIEW') {
    logger.info('Skipping escalation: issue is already closed/resolved', {
      issueId,
      level,
      status: issue.status,
    });
    return { skipped: true, reason: `ISSUE_${issue.status}` };
  }

  const config = issue.room?.admin?.escalation_config;
  const recipientEmail =
    level === ESCALATION_LEVELS.TOP ? config?.top_level : config?.middle_level;

  if (!recipientEmail) {
    logger.warn('Skipping escalation: authority email not configured', {
      issueId,
      level,
      adminId: issue.room?.admin_id,
    });
    return { skipped: true, reason: 'RECIPIENT_NOT_CONFIGURED' };
  }

  const appEnv = deps.env || env;
  const claimed = await metadataSvc.claimEscalationLevel(issueId, level, {
    env: appEnv,
  });
  if (!claimed) {
    logger.info('Skipping escalation: level already sent for this complaint', {
      issueId,
      level,
    });
    return { skipped: true, reason: 'ALREADY_SENT' };
  }

  let emailSent = false;
  try {
    await sendEmail(level, recipientEmail, issue);
    emailSent = true;
    await metadataSvc.markEscalationCompleted(issueId, level, recipientEmail, {
      env: appEnv,
    });

    if (level === ESCALATION_LEVELS.MIDDLE) {
      const adminEmail = resolveAdminEmail(issue.room?.admin_id);
      const isPlaceholderAdmin =
        adminEmail && adminEmail.toLowerCase() === 'admin@example.com';
      const shouldNotifyAdmin =
        typeof deps.sendAdminEscalatedNoticeEmail === 'function' ||
        (adminEmail &&
          !isPlaceholderAdmin &&
          adminEmail.toLowerCase() !== String(recipientEmail).toLowerCase());

      if (shouldNotifyAdmin) {
        const notifyAdmin =
          deps.sendAdminEscalatedNoticeEmail || sendAdminEscalatedNoticeEmail;
        try {
          await notifyAdmin(level, issue);
        } catch (adminNotifyErr) {
          logger.warn('Failed to send Stage 1 escalation copy to ADMIN_EMAIL', {
            issueId,
            error: adminNotifyErr.message,
          });
        }
      }
    }

    logger.info('Escalation email processed', { issueId, level, recipientEmail });
    return { sent: true, issueId, level, recipientEmail };
  } catch (err) {
    if (!emailSent) {
      // Release claim only when email delivery itself failed so BullMQ retry can resend.
      await metadataSvc.releaseEscalationClaim(issueId, level);
      throw err;
    }
    logger.warn(
      'Escalation email sent, but metadata recording failed; keeping deduplication claim to avoid duplicate emails',
      { issueId, level, error: err.message }
    );
    return {
      sent: true,
      metadataRecorded: false,
      issueId,
      level,
      recipientEmail,
    };
  }
}

export function startEscalationWorker() {
  const worker = new Worker(
    QUEUE_NAMES.ESCALATION,
    (job) => processEscalationJob(job),
    {
      connection: getBullMQConnectionOptions(),
      concurrency: 5,
    }
  );

  worker.on('completed', (job, result) => {
    logger.debug('Escalation job finished', { jobId: job.id, result });
  });

  worker.on('failed', (job, err) => {
    logger.error('Escalation job failed', {
      jobId: job?.id,
      issueId: job?.data?.issueId,
      level: job?.data?.level,
      error: err.message,
    });
  });

  return worker;
}
