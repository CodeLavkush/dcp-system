import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import * as issueMetadata from '../src/services/issueMetadata.service.js';
import { processEmailJob } from '../src/workers/email.worker.js';
import { processEscalationJob } from '../src/workers/escalation.worker.js';
import { createMockPrisma } from './helpers/mockPrisma.js';

describe('Escalation & Email Background Worker Logic', () => {
  let mockPrisma;
  let admin;
  let room;
  let student;
  let issue;
  let sentEmails;

  beforeEach(async () => {
    issueMetadata.clearMemoryIssueMetadata();
    mockPrisma = createMockPrisma();
    sentEmails = [];

    admin = await mockPrisma.admin.create({ data: { secret_code: 'hashed-secret' } });
    await mockPrisma.escalation_config.upsert({
      where: { admin_id: admin.id },
      update: {},
      create: {
        admin_id: admin.id,
        middle_level: 'hod@example.com',
        top_level: 'principal@example.com',
        issue_duration: BigInt(86400),
      },
    });

    room = await mockPrisma.room.create({
      data: {
        admin_id: admin.id,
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
        throw new Error('Temporary SMTP failure');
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
      /Temporary SMTP failure/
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
});
