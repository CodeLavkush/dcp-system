import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { UnrecoverableError } from 'bullmq';
import * as issueMetadata from '../src/services/issueMetadata.service.js';
import { processEmailJob } from '../src/workers/email.worker.js';
import { processEscalationJob } from '../src/workers/escalation.worker.js';
import { createMockPrisma } from './helpers/mockPrisma.js';

describe('Escalation & Email Background Worker Logic', () => {
  let mockPrisma;
  let room;
  let student;
  let issue;
  let sentEmails;

  beforeEach(async () => {
    issueMetadata.clearMemoryIssueMetadata();
    mockPrisma = createMockPrisma();
    sentEmails = [];

    await mockPrisma.escalation_config.upsert({
      where: { singleton_key: 1 },
      update: {},
      create: {
        singleton_key: 1,
        middle_level: 'hod@example.com',
        top_level: 'principal@example.com',
        issue_duration: BigInt(86400),
      },
    });

    room = await mockPrisma.room.create({
      data: {
        room_no: 301,
        room_type: 'CLASSROOM',
        floor_no: 3,
      },
    });

    student = await mockPrisma.student.create({
      data: {
        first_name: 'Riya',
        last_name: 'Patel',
        email: 'riya@college.edu',
        password: 'hashed-password',
      },
    });

    issue = await mockPrisma.issue.create({
      data: {
        room_id: room.id,
        student_id: student.id,
        worker_id: null,
        title: 'AC leaking water',
        status: 'REVIEW',
      },
    });
  });

  it('sends middle and top escalation emails once when issue stays REVIEW', async () => {
    const sendEscalationEmail = async (level, recipientEmail, targetIssue) => {
      sentEmails.push({ level, recipientEmail, issueId: targetIssue.id });
    };

    const res1 = await processEscalationJob(
      { id: 'job-1', data: { issueId: issue.id, level: 'MIDDLE' } },
      { prisma: mockPrisma, metadataService: issueMetadata, sendEscalationEmail }
    );
    assert.equal(res1.sent, true);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].recipientEmail, 'hod@example.com');

    // Duplicate trigger for MIDDLE must be deduplicated
    const dupMiddle = await processEscalationJob(
      { id: 'job-1b', data: { issueId: issue.id, level: 'MIDDLE' } },
      { prisma: mockPrisma, metadataService: issueMetadata, sendEscalationEmail }
    );
    assert.equal(dupMiddle.skipped, true);
    assert.equal(dupMiddle.reason, 'ALREADY_SENT');
    assert.equal(sentEmails.length, 1);

    const res2 = await processEscalationJob(
      { id: 'job-2', data: { issueId: issue.id, level: 'TOP' } },
      { prisma: mockPrisma, metadataService: issueMetadata, sendEscalationEmail }
    );
    assert.equal(res2.sent, true);
    assert.equal(sentEmails.length, 2);
    assert.equal(sentEmails[1].recipientEmail, 'principal@example.com');
  });

  it('never escalates a RESOLVED or REJECTED complaint', async () => {
    const sendEscalationEmail = async (level, recipientEmail) => {
      sentEmails.push({ level, recipientEmail });
    };

    await mockPrisma.issue.update({
      where: { id: issue.id },
      data: { status: 'RESOLVED' },
    });

    const resolvedRes = await processEscalationJob(
      { id: 'job-res', data: { issueId: issue.id, level: 'MIDDLE' } },
      { prisma: mockPrisma, metadataService: issueMetadata, sendEscalationEmail }
    );
    assert.equal(resolvedRes.skipped, true);
    assert.equal(resolvedRes.reason, 'ISSUE_RESOLVED');
    assert.equal(sentEmails.length, 0);

    await mockPrisma.issue.update({
      where: { id: issue.id },
      data: { status: 'REJECTED' },
    });

    const rejectedRes = await processEscalationJob(
      { id: 'job-rej', data: { issueId: issue.id, level: 'TOP' } },
      { prisma: mockPrisma, metadataService: issueMetadata, sendEscalationEmail }
    );
    assert.equal(rejectedRes.skipped, true);
    assert.equal(rejectedRes.reason, 'ISSUE_REJECTED');
    assert.equal(sentEmails.length, 0);
  });

  it('releases claim if email sending throws so retry works and still checks DB status', async () => {
    let attempts = 0;
    const flakySend = async (level, recipientEmail) => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Temporary Mailjet API failure');
      }
      sentEmails.push({ level, recipientEmail });
    };

    await assert.rejects(
      () =>
        processEscalationJob(
          { id: 'job-retry', data: { issueId: issue.id, level: 'MIDDLE' } },
          {
            prisma: mockPrisma,
            metadataService: issueMetadata,
            sendEscalationEmail: flakySend,
          }
        ),
      /Temporary Mailjet API failure/
    );

    const retryResult = await processEscalationJob(
      { id: 'job-retry', data: { issueId: issue.id, level: 'MIDDLE' } },
      {
        prisma: mockPrisma,
        metadataService: issueMetadata,
        sendEscalationEmail: flakySend,
      }
    );
    assert.equal(retryResult.sent, true);
    assert.equal(sentEmails.length, 1);
  });

  it('keeps deduplication claim if email succeeded and metadata write fails so authority is never emailed twice', async () => {
    const sendEscalationEmail = async (level, recipientEmail) => {
      sentEmails.push({ level, recipientEmail });
    };

    const flakyMetadata = {
      claimEscalationLevel: issueMetadata.claimEscalationLevel,
      releaseEscalationClaim: issueMetadata.releaseEscalationClaim,
      markEscalationCompleted: async () => {
        throw new Error('Redis write timeout');
      },
    };

    const first = await processEscalationJob(
      { id: 'job-meta-fail-1', data: { issueId: issue.id, level: 'MIDDLE' } },
      {
        prisma: mockPrisma,
        metadataService: flakyMetadata,
        sendEscalationEmail,
      }
    );
    assert.equal(first.sent, true);
    assert.equal(first.metadataRecorded, false);
    assert.equal(sentEmails.length, 1);

    // Subsequent job must be skipped as ALREADY_SENT instead of sending a duplicate email
    const second = await processEscalationJob(
      { id: 'job-meta-fail-2', data: { issueId: issue.id, level: 'MIDDLE' } },
      {
        prisma: mockPrisma,
        metadataService: issueMetadata,
        sendEscalationEmail,
      }
    );
    assert.equal(second.skipped, true);
    assert.equal(second.reason, 'ALREADY_SENT');
    assert.equal(sentEmails.length, 1);
  });

  it('dispatches all notification job types in email worker', async () => {
    const calls = [];
    const fakeEmailService = {
      sendWorkerAssignedEmail: async (p) => calls.push(['WORKER_ASSIGNED', p]),
      sendAdminNoWorkerEmail: async (p) =>
        calls.push(['NO_WORKER_AVAILABLE_ADMIN', p]),
      sendAdminWorkerRejectedEmail: async (p) =>
        calls.push(['WORKER_REJECTED_ADMIN', p]),
    };

    await processEmailJob(
      { id: 'e1', data: { type: 'WORKER_ASSIGNED', payload: { issueId: '1' } } },
      { emailService: fakeEmailService }
    );
    await processEmailJob(
      {
        id: 'e2',
        data: { type: 'NO_WORKER_AVAILABLE_ADMIN', payload: { issueId: '2' } },
      },
      { emailService: fakeEmailService }
    );
    await processEmailJob(
      { id: 'e3', data: { type: 'WORKER_REJECTED_ADMIN', payload: { issueId: '3' } } },
      { emailService: fakeEmailService }
    );

    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.map((c) => c[0]),
      ['WORKER_ASSIGNED', 'NO_WORKER_AVAILABLE_ADMIN', 'WORKER_REJECTED_ADMIN']
    );
  });

  it('notifies configured admin callback on Stage 1 escalation without duplicating authority email', async () => {
    const authorityEmails = [];
    const adminNotices = [];

    const res = await processEscalationJob(
      { id: 'job-stage1-admin', data: { issueId: issue.id, level: 'MIDDLE' } },
      {
        prisma: mockPrisma,
        metadataService: issueMetadata,
        sendEscalationEmail: async (level, recipientEmail, targetIssue) => {
          authorityEmails.push({ level, recipientEmail, issueId: targetIssue.id });
        },
        sendAdminEscalatedNoticeEmail: async (
          level,
          targetIssue,
          escalationConfig
        ) => {
          adminNotices.push({
            level,
            issueId: targetIssue.id,
            duration: escalationConfig?.issue_duration,
          });
        },
      }
    );

    assert.equal(res.sent, true);
    assert.equal(authorityEmails.length, 1);
    assert.equal(authorityEmails[0].recipientEmail, 'hod@example.com');
    assert.equal(adminNotices.length, 1);
    assert.equal(adminNotices[0].level, 'MIDDLE');
    assert.equal(Number(adminNotices[0].duration), 86400);
  });

  it('propagates UnrecoverableError without false completion claim while releasing lock', async () => {
    const permFailSend = async () => {
      throw new UnrecoverableError('Mailjet HTTP 403 unverified sender domain');
    };

    await assert.rejects(
      () =>
        processEscalationJob(
          { id: 'job-unrec', data: { issueId: issue.id, level: 'MIDDLE' } },
          {
            prisma: mockPrisma,
            metadataService: issueMetadata,
            sendEscalationEmail: permFailSend,
          }
        ),
      (err) => err instanceof UnrecoverableError
    );

    // Confirm Redis lock was released (next valid attempt can claim cleanly after sender fix)
    let sentAfterFix = 0;
    const recovered = await processEscalationJob(
      { id: 'job-unrec-2', data: { issueId: issue.id, level: 'MIDDLE' } },
      {
        prisma: mockPrisma,
        metadataService: issueMetadata,
        sendEscalationEmail: async () => {
          sentAfterFix += 1;
        },
      }
    );
    assert.equal(recovered.sent, true);
    assert.equal(sentAfterFix, 1);
  });
});
