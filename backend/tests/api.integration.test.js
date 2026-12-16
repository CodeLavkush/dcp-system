import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import * as adminService from '../src/services/admin.service.js';
import * as authService from '../src/services/auth.service.js';
import * as issueService from '../src/services/issue.service.js';
import * as issueMetadata from '../src/services/issueMetadata.service.js';
import * as tokenBlacklist from '../src/services/tokenBlacklist.service.js';
import { hashSecret } from '../src/utils/password.js';
import { createMockPrisma } from './helpers/mockPrisma.js';

function createTestServices(mockPrisma, spyQueues) {
  const deps = {
    prisma: mockPrisma,
    metadataService: issueMetadata,
    queueService: spyQueues,
    tokenBlacklist,
  };

  return {
    prisma: mockPrisma,
    metadata: issueMetadata,
    healthCheck: async () => ({
      statusCode: 200,
      body: {
        success: true,
        message: 'Service healthy',
        data: { status: 'ok', dependencies: { postgres: 'up', redis: 'up' } },
      },
    }),
    auth: {
      registerStudent: (payload) => authService.registerStudent(payload, deps),
      loginStudent: (payload) => authService.loginStudent(payload, deps),
      loginWorker: (payload) => authService.loginWorker(payload, deps),
      loginAdmin: (payload) => authService.loginAdmin(payload, deps),
      logoutSession: (user) => authService.logoutSession(user, deps),
      getCurrentUser: (user) => authService.getCurrentUser(user, deps),
    },
    issue: {
      listRooms: (q) => issueService.listRooms(q, deps),
      getRoomWorkers: (roomId) => issueService.getRoomWorkers(roomId, deps),
      createStudentIssue: (studentId, p) =>
        issueService.createStudentIssue(studentId, p, deps),
      listStudentIssues: (studentId, q) =>
        issueService.listStudentIssues(studentId, q, deps),
      getStudentIssueById: (studentId, issueId) =>
        issueService.getStudentIssueById(studentId, issueId, deps),
      getStudentIssueHistory: (studentId, issueId) =>
        issueService.getStudentIssueHistory(studentId, issueId, deps),
      listWorkerIssues: (workerId, q) =>
        issueService.listWorkerIssues(workerId, q, deps),
      getWorkerIssueById: (workerId, issueId) =>
        issueService.getWorkerIssueById(workerId, issueId, deps),
      acceptWorkerIssue: (workerId, issueId, p) =>
        issueService.acceptWorkerIssue(workerId, issueId, p, deps),
      rejectWorkerIssue: (workerId, issueId, p) =>
        issueService.rejectWorkerIssue(workerId, issueId, p, deps),
      updateWorkerIssueStatus: (workerId, issueId, p) =>
        issueService.updateWorkerIssueStatus(workerId, issueId, p, deps),
      resolveWorkerIssue: (workerId, issueId, p) =>
        issueService.resolveWorkerIssue(workerId, issueId, p, deps),
      getAdminDashboard: (adminId) => issueService.getAdminDashboard(adminId, deps),
      listAdminIssues: (adminId, q) => issueService.listAdminIssues(adminId, q, deps),
      getAdminIssueById: (adminId, issueId) =>
        issueService.getAdminIssueById(adminId, issueId, deps),
      resolveAdminIssue: (adminId, issueId, p) =>
        issueService.resolveAdminIssue(adminId, issueId, p, deps),
      rejectAdminIssue: (adminId, issueId, p) =>
        issueService.rejectAdminIssue(adminId, issueId, p, deps),
    },
    admin: {
      listAdminWorkers: (adminId) => adminService.listAdminWorkers(adminId, deps),
      createWorker: (adminId, p) => adminService.createWorker(adminId, p, deps),
      updateWorker: (adminId, wId, p) =>
        adminService.updateWorker(adminId, wId, p, deps),
      deleteWorker: (adminId, wId) => adminService.deleteWorker(adminId, wId, deps),
      listAdminRooms: (adminId) => adminService.listAdminRooms(adminId, deps),
      createRoom: (adminId, p) => adminService.createRoom(adminId, p, deps),
      updateRoom: (adminId, rId, p) => adminService.updateRoom(adminId, rId, p, deps),
      deleteRoom: (adminId, rId) => adminService.deleteRoom(adminId, rId, deps),
      setRoomWorkers: (adminId, rId, ids) =>
        adminService.setRoomWorkers(adminId, rId, ids, deps),
      getEscalationConfig: (adminId) =>
        adminService.getEscalationConfig(adminId, deps),
      upsertEscalationConfig: (adminId, p) =>
        adminService.upsertEscalationConfig(adminId, p, deps),
    },
  };
}

describe('DCP Backend API Integration Tests', () => {
  let mockPrisma;
  let spyQueues;
  let app;
  let adminSecret;
  let secondAdmin;
  const createdUploadFiles = [];

  beforeEach(async () => {
    issueMetadata.clearMemoryIssueMetadata();
    tokenBlacklist.clearMemoryBlacklist();
    mockPrisma = createMockPrisma();

    spyQueues = {
      emailJobs: [],
      scheduledEscalations: [],
      cancelledEscalations: [],
      enqueueEmailJob: async (type, payload) => {
        spyQueues.emailJobs.push({ type, payload });
        return `email-${spyQueues.emailJobs.length}`;
      },
      scheduleEscalationJobs: async (issueId, adminId, durationSeconds) => {
        spyQueues.scheduledEscalations.push({ issueId, adminId, durationSeconds });
        return {
          scheduled: true,
          middleJobId: `escalate-${issueId}-middle`,
          topJobId: `escalate-${issueId}-top`,
          intervalSeconds: durationSeconds,
        };
      },
      cancelEscalationJobs: async (issueId) => {
        spyQueues.cancelledEscalations.push(issueId);
        return { cancelled: [`escalate-${issueId}-middle`, `escalate-${issueId}-top`] };
      },
    };

    adminSecret = 'SuperSecretAdmin2026!';
    await mockPrisma.admin.create({
      data: {
        secret_code: await hashSecret(adminSecret),
      },
    });
    secondAdmin = await mockPrisma.admin.create({
      data: {
        secret_code: await hashSecret('OtherAdminSecret2026!'),
      },
    });

    app = createApp({ services: createTestServices(mockPrisma, spyQueues) });
  });

  afterEach(async () => {
    while (createdUploadFiles.length > 0) {
      const fileName = createdUploadFiles.pop();
      const target = path.resolve(process.cwd(), 'uploads', 'issues', fileName);
      await fs.unlink(target).catch(() => {});
    }
  });

  it('serves health checks and OpenAPI Swagger documentation', async () => {
    const healthRes = await request(app).get('/api/v1/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.data.status, 'ok');

    const specRes = await request(app).get('/api-docs.json');
    assert.equal(specRes.status, 200);
    assert.equal(specRes.body.openapi, '3.0.3');
    assert.ok(specRes.body.paths['/api/v1/issues']);

    const uiRes = await request(app).get('/api-docs/');
    assert.equal(uiRes.status, 200);
    assert.match(uiRes.text, /swagger-ui/i);
  });

  it('enforces authentication, RBAC, and logout token revocation', async () => {
    const unauth = await request(app).get('/api/v1/auth/me');
    assert.equal(unauth.status, 401);

    const regRes = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Aarav',
        lastName: 'Sharma',
        email: 'aarav@college.edu',
        password: 'Password123!',
        department: 'SCIENCE',
        course: 'BSCIIT',
      });
    assert.equal(regRes.status, 201);
    const studentToken = regRes.body.data.accessToken;
    assert.equal(regRes.body.data.user.password, undefined);

    const dupRes = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Aarav',
        lastName: 'Sharma',
        email: 'aarav@college.edu',
        password: 'Password123!',
      });
    assert.equal(dupRes.status, 409);

    const forbiddenAdmin = await request(app)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(forbiddenAdmin.status, 403);

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.data.user.role, 'STUDENT');

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(logoutRes.status, 200);

    const revokedRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(revokedRes.status, 401);
  });

  it('runs complete complaint submission, worker accept/reject, admin routing, escalation scheduling, and resolution workflow', async () => {
    // 1. Admin logs in & configures escalation + worker + rooms
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.body.data.accessToken;

    const configRes = await request(app)
      .put('/api/v1/admin/escalation-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        middleLevel: 'hod@example.com',
        topLevel: 'principal@example.com',
        issueDuration: 86400,
      });
    assert.equal(configRes.status, 200);
    assert.equal(configRes.body.data.config.issueDuration, 86400);

    const workerCreate = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Ramesh',
        lastName: 'Verma',
        email: 'ramesh@college.edu',
        password: 'WorkerPass123!',
        role: 'ELECTRICIAN',
      });
    assert.equal(workerCreate.status, 201);
    const workerId = workerCreate.body.data.worker.id;

    // Cross-admin worker assignment must be rejected
    const otherWorker = await mockPrisma.worker.create({
      data: {
        admin_id: secondAdmin.id,
        first_name: 'External',
        last_name: 'Worker',
        email: 'ext@college.edu',
        password: await hashSecret('External123!'),
        role: 'PLUMBER',
      },
    });

    const badRoom = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 101,
        roomType: 'CLASSROOM',
        floorNo: 1,
        buildingType: 'NEW',
        workerIds: [otherWorker.id],
      });
    assert.equal(badRoom.status, 400);

    // Create room with worker + empty room without workers
    const roomWithWorker = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 101,
        roomType: 'CLASSROOM',
        floorNo: 1,
        buildingType: 'NEW',
        workerIds: [workerId],
      });
    assert.equal(roomWithWorker.status, 201);
    const roomId = roomWithWorker.body.data.room.id;

    const emptyRoomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 204,
        roomType: 'LAB',
        floorNo: 2,
        buildingType: 'OLD',
      });
    assert.equal(emptyRoomRes.status, 201);
    const emptyRoomId = emptyRoomRes.body.data.room.id;

    // 2. Register Student A and Student B
    const regA = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Student',
        lastName: 'One',
        email: 's1@college.edu',
        password: 'Password123!',
      });
    const studentAToken = regA.body.data.accessToken;

    const regB = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Student',
        lastName: 'Two',
        email: 's2@college.edu',
        password: 'Password123!',
      });
    const studentBToken = regB.body.data.accessToken;

    // Student checks rooms & workers
    const workersInRoom = await request(app)
      .get(`/api/v1/rooms/${roomId}/workers`)
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(workersInRoom.status, 200);
    assert.equal(workersInRoom.body.data.workers.length, 1);

    // Omitting workerId when workers are available fails
    const missingWorkerIssue = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId,
        title: 'Projector not working',
      });
    assert.equal(missingWorkerIssue.status, 400);

    // Valid complaint submission with worker
    const issueRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId,
        workerId,
        title: 'Projector not working',
        description: 'The classroom projector is not turning on.',
      });
    assert.equal(issueRes.status, 201);
    assert.equal(issueRes.body.data.status, 'REVIEW');
    const issueId = issueRes.body.data.issueId;

    assert.equal(spyQueues.emailJobs[0].type, 'WORKER_ASSIGNED');
    assert.equal(spyQueues.scheduledEscalations[0].durationSeconds, 86400);

    // Student B cannot view Student A's complaint
    const otherStudentGet = await request(app)
      .get(`/api/v1/issues/${issueId}`)
      .set('Authorization', `Bearer ${studentBToken}`);
    assert.equal(otherStudentGet.status, 403);

    // Complaint in room with NO workers routes directly to Admin
    const noWorkerIssueRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId: emptyRoomId,
        title: 'Broken lab AC',
      });
    assert.equal(noWorkerIssueRes.status, 201);
    assert.equal(noWorkerIssueRes.body.data.routedTo, 'ADMIN');
    assert.equal(spyQueues.emailJobs[1].type, 'NO_WORKER_AVAILABLE_ADMIN');

    // 3. Worker logs in, accepts, updates progress, then rejects with reason
    const workerLogin = await request(app)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'ramesh@college.edu', password: 'WorkerPass123!' });
    assert.equal(workerLogin.status, 200);
    const workerToken = workerLogin.body.data.accessToken;

    const acceptRes = await request(app)
      .patch(`/api/v1/worker/issues/${issueId}/accept`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ note: 'Inspecting shortly' });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.data.status, 'REVIEW');
    assert.equal(acceptRes.body.data.workflowState, 'ACCEPTED');

    const rejectRes = await request(app)
      .patch(`/api/v1/worker/issues/${issueId}/reject`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ reason: 'Requires projector vendor repair' });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.body.data.status, 'REVIEW');
    assert.equal(rejectRes.body.data.workerId, null);
    assert.equal(rejectRes.body.data.rejectionReason, 'Requires projector vendor repair');
    assert.equal(spyQueues.emailJobs[2].type, 'WORKER_REJECTED_ADMIN');

    // Worker no longer owns the rejected complaint
    const workerAccessAfterReject = await request(app)
      .get(`/api/v1/worker/issues/${issueId}`)
      .set('Authorization', `Bearer ${workerToken}`);
    assert.equal(workerAccessAfterReject.status, 403);

    // Student sees full history including rejection reason
    const historyRes = await request(app)
      .get(`/api/v1/issues/${issueId}/history`)
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(historyRes.status, 200);
    assert.ok(
      historyRes.body.data.history.some((e) => e.type === 'WORKER_REJECTED')
    );

    // 4. Admin views unassigned issues and resolves the complaint
    const adminIssuesRes = await request(app)
      .get('/api/v1/admin/issues?unassignedOnly=true')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(adminIssuesRes.status, 200);
    assert.equal(adminIssuesRes.body.data.items.length, 2);

    const resolveRes = await request(app)
      .patch(`/api/v1/admin/issues/${issueId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resolutionNote: 'Replaced projector HDMI board' });
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.body.data.status, 'RESOLVED');
    assert.ok(spyQueues.cancelledEscalations.includes(issueId));

    // Removing worker strips UUID from room.worker_id
    const deleteWorkerRes = await request(app)
      .delete(`/api/v1/admin/workers/${workerId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(deleteWorkerRes.status, 200);

    const updatedRoomsRes = await request(app)
      .get('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`);
    const targetRoom = updatedRoomsRes.body.data.rooms.find((r) => r.id === roomId);
    assert.deepEqual(targetRoom.workerIds, []);

    // Admin can reject/close an open unassigned complaint and cancel its escalation jobs
    const noWorkerIssueId = noWorkerIssueRes.body.data.issueId;
    const adminRejectRes = await request(app)
      .patch(`/api/v1/admin/issues/${noWorkerIssueId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Duplicate maintenance request' });
    assert.equal(adminRejectRes.status, 200);
    assert.equal(adminRejectRes.body.data.status, 'REJECTED');
    assert.ok(spyQueues.cancelledEscalations.includes(noWorkerIssueId));

    // Create second worker, attach to emptyRoom, submit & resolve as worker
    const w2Create = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Suresh',
        lastName: 'Nair',
        email: 'suresh@college.edu',
        password: 'WorkerPass123!',
        role: 'TECHNICIAN',
      });
    const w2Id = w2Create.body.data.worker.id;

    const assignRoomRes = await request(app)
      .put(`/api/v1/admin/rooms/${emptyRoomId}/workers`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ workerIds: [w2Id] });
    assert.equal(assignRoomRes.status, 200);
    assert.deepEqual(assignRoomRes.body.data.room.workerIds, [w2Id]);

    const w2IssueRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId: emptyRoomId,
        workerId: w2Id,
        title: 'Lab monitor flickering',
      });
    assert.equal(w2IssueRes.status, 201);
    const w2IssueId = w2IssueRes.body.data.issueId;

    const w2Login = await request(app)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'suresh@college.edu', password: 'WorkerPass123!' });
    const w2Token = w2Login.body.data.accessToken;

    const w2StatusRes = await request(app)
      .patch(`/api/v1/worker/issues/${w2IssueId}/status`)
      .set('Authorization', `Bearer ${w2Token}`)
      .send({ status: 'IN_PROGRESS', note: 'Testing VGA cable' });
    assert.equal(w2StatusRes.status, 200);
    assert.equal(w2StatusRes.body.data.workflowState, 'IN_PROGRESS');

    const w2ResolveRes = await request(app)
      .patch(`/api/v1/worker/issues/${w2IssueId}/resolve`)
      .set('Authorization', `Bearer ${w2Token}`)
      .send({ resolutionNote: 'Replaced faulty DisplayPort cable' });
    assert.equal(w2ResolveRes.status, 200);
    assert.equal(w2ResolveRes.body.data.status, 'RESOLVED');
    assert.ok(spyQueues.cancelledEscalations.includes(w2IssueId));
  });

  it('validates image magic bytes on upload and serves valid images', async () => {
    const reg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Image',
        lastName: 'Tester',
        email: 'img@college.edu',
        password: 'Password123!',
      });
    const token = reg.body.data.accessToken;

    // Spoofed PNG (plain text bytes) must be rejected
    const badUpload = await request(app)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${token}`)
      .attach('image', Buffer.from('not-actually-a-png-file'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    assert.equal(badUpload.status, 400);

    // Valid PNG magic header
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const goodUpload = await request(app)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${token}`)
      .attach('image', validPng, {
        filename: 'issue.png',
        contentType: 'image/png',
      });
    assert.equal(goodUpload.status, 201);
    const fileName = path.basename(goodUpload.body.data.objectKey);
    createdUploadFiles.push(fileName);

    const fetchImg = await request(app).get(`/api/v1/uploads/issues/${fileName}`);
    assert.equal(fetchImg.status, 200);
    assert.equal(fetchImg.headers['content-type'], 'image/png');
  });
});
