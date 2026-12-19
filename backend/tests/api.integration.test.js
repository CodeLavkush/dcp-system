import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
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
      getStudentDashboard: (studentId) =>
        issueService.getStudentDashboard(studentId, deps),
      listStudentIssues: (studentId, q) =>
        issueService.listStudentIssues(studentId, q, deps),
      getStudentIssueById: (studentId, issueId) =>
        issueService.getStudentIssueById(studentId, issueId, deps),
      getStudentIssueHistory: (studentId, issueId) =>
        issueService.getStudentIssueHistory(studentId, issueId, deps),
      deleteStudentIssue: (studentId, issueId) =>
        issueService.deleteStudentIssue(studentId, issueId, deps),
      getWorkerDashboard: (workerId) =>
        issueService.getWorkerDashboard(workerId, deps),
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
      deleteWorkerIssue: (workerId, issueId) =>
        issueService.deleteWorkerIssue(workerId, issueId, deps),
      getAdminDashboard: (adminId) => issueService.getAdminDashboard(adminId, deps),
      listAdminIssues: (adminId, q) => issueService.listAdminIssues(adminId, q, deps),
      getAdminIssueById: (adminId, issueId) =>
        issueService.getAdminIssueById(adminId, issueId, deps),
      resolveAdminIssue: (adminId, issueId, p) =>
        issueService.resolveAdminIssue(adminId, issueId, p, deps),
      rejectAdminIssue: (adminId, issueId, p) =>
        issueService.rejectAdminIssue(adminId, issueId, p, deps),
      deleteAdminIssue: (adminId, issueId) =>
        issueService.deleteAdminIssue(adminId, issueId, deps),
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

    assert.equal(
      loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: '0123456789abcdef0123456789abcdef',
      }).SWAGGER_ACCESS,
      'disabled'
    );
    const disabledApp = createApp({
      swaggerAccess: 'disabled',
      services: createTestServices(mockPrisma, spyQueues),
    });
    assert.equal((await request(disabledApp).get('/api-docs.json')).status, 404);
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
    assert.equal(spyQueues.emailJobs[1].payload.recipientEmail, 'hod@example.com');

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
    assert.equal(spyQueues.emailJobs[2].payload.recipientEmail, 'hod@example.com');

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

  it('protects /api-docs in admin mode, strips cross-role PII & escalation emails, and rejects untrusted image URLs', async () => {
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    const workerCreate = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Karan',
        lastName: 'Mehta',
        email: 'karan@college.edu',
        password: 'WorkerPass123!',
        role: 'TECHNICIAN',
      });
    const workerId = workerCreate.body.data.worker.id;

    const roomCreate = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 405,
        roomType: 'LAB',
        floorNo: 4,
        buildingType: 'NEW',
        workerIds: [workerId],
      });
    const roomId = roomCreate.body.data.room.id;

    const regStudent = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Neha',
        lastName: 'Joshi',
        email: 'neha@college.edu',
        password: 'Password123!',
        rollNo: 22,
      });
    const studentToken = regStudent.body.data.accessToken;

    const workerLogin = await request(app)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'karan@college.edu', password: 'WorkerPass123!' });
    const workerToken = workerLogin.body.data.accessToken;

    // 1. Admin-gated Swagger mode blocks unauthenticated, student, and worker requests
    const protectedApp = createApp({
      swaggerAccess: 'admin',
      services: createTestServices(mockPrisma, spyQueues),
    });

    assert.equal((await request(protectedApp).get('/api-docs.json')).status, 401);
    assert.equal(
      (
        await request(protectedApp)
          .get('/api-docs.json')
          .set('Authorization', `Bearer ${studentToken}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(protectedApp)
          .get('/api-docs.json')
          .set('Authorization', `Bearer ${workerToken}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(protectedApp)
          .get('/api-docs.json')
          .set('Authorization', `Bearer ${adminToken}`)
      ).status,
      200
    );

    // 2. Untrusted external imageUrl is rejected on complaint creation
    const badImageRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId,
        workerId,
        title: 'Broken smart board',
        imageUrl: 'https://evil.example/tracker.png',
      });
    assert.equal(badImageRes.status, 400);

    // 3. Room workers endpoint omits worker email & adminId for students
    const roomWorkersRes = await request(app)
      .get(`/api/v1/rooms/${roomId}/workers`)
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(roomWorkersRes.status, 200);
    assert.equal(roomWorkersRes.body.data.workers[0].email, undefined);
    assert.equal(roomWorkersRes.body.data.workers[0].adminId, undefined);
    assert.equal(roomWorkersRes.body.data.room.workerIds, undefined);

    // 4. Create valid issue and simulate an escalation history event containing authority email
    const issueRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId,
        workerId,
        title: 'Broken smart board',
      });
    assert.equal(issueRes.status, 201);
    const issueId = issueRes.body.data.issueId;

    await issueMetadata.markEscalationCompleted(
      issueId,
      'MIDDLE',
      'secret-hod@college.edu'
    );

    // Student does not see escalation status, worker email, or authority email in history
    const studentDetail = await request(app)
      .get(`/api/v1/issues/${issueId}`)
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(studentDetail.status, 200);
    assert.equal(studentDetail.body.data.escalation, undefined);
    assert.equal(studentDetail.body.data.worker.email, undefined);
    assert.equal(
      studentDetail.body.data.history.some(
        (e) =>
          e.type === 'ESCALATED_MIDDLE' ||
          String(e.message).includes('secret-hod@college.edu')
      ),
      false
    );

    // Worker does not see student email/rollNo or authority email in history
    const workerDetail = await request(app)
      .get(`/api/v1/worker/issues/${issueId}`)
      .set('Authorization', `Bearer ${workerToken}`);
    assert.equal(workerDetail.status, 200);
    assert.equal(workerDetail.body.data.escalation, undefined);
    assert.equal(workerDetail.body.data.student.email, undefined);
    assert.equal(workerDetail.body.data.student.rollNo, undefined);
    assert.equal(
      workerDetail.body.data.history.some(
        (e) =>
          e.type === 'ESCALATED_MIDDLE' ||
          String(e.message).includes('secret-hod@college.edu')
      ),
      false
    );

    // Admin still sees full escalation state, authority email history, and student email
    const adminDetail = await request(app)
      .get(`/api/v1/admin/issues/${issueId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(adminDetail.status, 200);
    assert.equal(adminDetail.body.data.escalation.middleSent, true);
    assert.equal(adminDetail.body.data.student.email, 'neha@college.edu');
    assert.equal(
      adminDetail.body.data.history.some((e) => e.type === 'ESCALATED_MIDDLE'),
      true
    );

    // 5. Worker escalation blocks Worker only; Admin (TOP) escalation blocks Admin resolve/reject;
    // attaching image to a RESOLVED non-escalated issue is blocked
    const blockedWorkerAccept = await request(app)
      .patch(`/api/v1/worker/issues/${issueId}/accept`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({});
    assert.equal(blockedWorkerAccept.status, 400);

    await issueMetadata.markEscalationCompleted(
      issueId,
      'TOP',
      'secret-principal@college.edu'
    );

    const blockedResolve = await request(app)
      .patch(`/api/v1/admin/issues/${issueId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resolutionNote: 'Should be blocked after escalation' });
    assert.equal(blockedResolve.status, 400);

    const resolveTargetRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId,
        workerId,
        title: 'Bulb replacement check',
      });
    assert.equal(resolveTargetRes.status, 201);
    const resolveTargetId = resolveTargetRes.body.data.issueId;

    const resolveRes = await request(app)
      .patch(`/api/v1/admin/issues/${resolveTargetId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resolutionNote: 'Fixed power supply' });
    assert.equal(resolveRes.status, 200);

    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const lateAttach = await request(app)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .field('issueId', resolveTargetId)
      .attach('image', validPng, {
        filename: 'late.png',
        contentType: 'image/png',
      });
    assert.equal(lateAttach.status, 400);

    // 6. Concurrent reject/resolve conflict returns 409 and never reopens RESOLVED issue
    const issue2Res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId,
        workerId,
        title: 'Concurrent race test',
      });
    assert.equal(issue2Res.status, 201);
    const issue2Id = issue2Res.body.data.issueId;

    const originalTx = mockPrisma.$transaction;
    let simulatedRace = false;
    mockPrisma.$transaction = async (fn) => {
      if (!simulatedRace) {
        simulatedRace = true;
        // Simulate Admin resolving the issue between initial read and updateMany
        await mockPrisma.issue.update({
          where: { id: issue2Id },
          data: { status: 'RESOLVED' },
        });
      }
      return originalTx(fn);
    };

    const racedReject = await request(app)
      .patch(`/api/v1/worker/issues/${issue2Id}/reject`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ reason: 'Too late to reject' });
    mockPrisma.$transaction = originalTx;

    assert.equal(racedReject.status, 409);
    const persisted = await mockPrisma.issue.findUnique({ where: { id: issue2Id } });
    assert.equal(persisted.status, 'RESOLVED');
  });

  it('exposes admin-configured timer immediately on assignment, passes duration to email, and stops on resolve/reject', async () => {
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    await request(app)
      .put('/api/v1/admin/escalation-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        middleLevel: 'hod@college.edu',
        topLevel: 'principal@college.edu',
        issueDuration: 300,
      });

    const wRes = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Ravi',
        lastName: 'Verma',
        email: 'ravi@college.edu',
        password: 'WorkerPass123!',
        role: 'ELECTRICIAN',
      });
    const workerId = wRes.body.data.worker.id;

    const rRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 501,
        roomType: 'CLASSROOM',
        floorNo: 5,
        buildingType: 'NEW',
        workerIds: [workerId],
      });
    const roomId = rRes.body.data.room.id;

    const stuReg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Amit',
        lastName: 'Kumar',
        email: 'amit@college.edu',
        password: 'Password123!',
      });
    const studentToken = stuReg.body.data.accessToken;

    const wLogin = await request(app)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'ravi@college.edu', password: 'WorkerPass123!' });
    const workerToken = wLogin.body.data.accessToken;

    // 1. Submit complaint -> Worker email includes durationSeconds & Worker list immediately has timer
    const createRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId,
        workerId,
        title: 'Fan regulator sparking',
      });
    assert.equal(createRes.status, 201);
    const issueId = createRes.body.data.issueId;
    assert.equal(createRes.body.data.timer, undefined);

    const assignedEmailJob = spyQueues.emailJobs.find(
      (j) => j.type === 'WORKER_ASSIGNED' && j.payload.issueId === issueId
    );
    assert.ok(assignedEmailJob);
    assert.equal(assignedEmailJob.payload.durationSeconds, 300);

    const workerListRes = await request(app)
      .get('/api/v1/worker/issues')
      .set('Authorization', `Bearer ${workerToken}`);
    assert.equal(workerListRes.status, 200);
    const listedIssue = workerListRes.body.data.items.find((i) => i.id === issueId);
    assert.equal(listedIssue.timer.durationSeconds, 300);
    assert.equal(listedIssue.timer.escalated, false);
    assert.equal(listedIssue.timer.stoppedAt, null);
    assert.equal(listedIssue.timer.topDeadlineAt, undefined);
    assert.equal(listedIssue.escalation, undefined);

    // 2. Accept keeps timer running; Resolve stops it
    const acceptRes = await request(app)
      .patch(`/api/v1/worker/issues/${issueId}/accept`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({});
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.data.timer.durationSeconds, 300);
    assert.equal(acceptRes.body.data.timer.stoppedAt, null);

    const resolveRes = await request(app)
      .patch(`/api/v1/worker/issues/${issueId}/resolve`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ resolutionNote: 'Replaced regulator' });
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.body.data.status, 'RESOLVED');
    assert.ok(resolveRes.body.data.timer.stoppedAt);
    assert.ok(spyQueues.cancelledEscalations.includes(issueId));

    // 3. Non-escalated Admin reject stops timer & cancels scheduled escalation jobs
    const create2Res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId,
        workerId,
        title: 'Main switch tripping',
      });
    const issue2Id = create2Res.body.data.issueId;

    const adminRejectRes = await request(app)
      .patch(`/api/v1/admin/issues/${issue2Id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Duplicate report' });
    assert.equal(adminRejectRes.status, 200);
    assert.equal(adminRejectRes.body.data.status, 'REJECTED');
    assert.ok(adminRejectRes.body.data.timer.stoppedAt);
    assert.ok(spyQueues.cancelledEscalations.includes(issue2Id));

    // 4. Role-specific escalation visibility & backend mutation guards:
    // - Worker escalation (MIDDLE / middle deadline elapsed) blocks Worker actions (400)
    //   while allowing Admin resolve and reject actions (200)
    // - Top-Level escalation (TOP / top deadline elapsed / both) blocks Worker actions (400)
    //   and blocks Admin resolve (400), while still allowing Admin reject with reason (200)
    // - Non-escalated issues retain all actions (200)
    const escMidCreate = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ roomId, workerId, title: 'Escalated middle check' });
    const escMidId = escMidCreate.body.data.issueId;
    await issueMetadata.markEscalationCompleted(escMidId, 'MIDDLE', 'hod@college.edu');

    const escTopCreate = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ roomId, workerId, title: 'Escalated top check' });
    const escTopId = escTopCreate.body.data.issueId;
    await issueMetadata.markEscalationCompleted(escTopId, 'TOP', 'principal@college.edu');

    const escBothCreate = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ roomId, workerId, title: 'Escalated middle and top check' });
    const escBothId = escBothCreate.body.data.issueId;
    await issueMetadata.markEscalationCompleted(escBothId, 'MIDDLE', 'hod@college.edu');
    await issueMetadata.markEscalationCompleted(escBothId, 'TOP', 'principal@college.edu');

    const escDeadlineCreate = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ roomId, workerId, title: 'Middle deadline elapsed check' });
    const escDeadlineId = escDeadlineCreate.body.data.issueId;
    await issueMetadata.updateIssueMetadata(escDeadlineId, {
      timer: {
        startedAt: new Date(Date.now() - 600_000).toISOString(),
        middleDeadlineAt: new Date(Date.now() - 300_000).toISOString(),
        topDeadlineAt: new Date(Date.now() + 600_000).toISOString(),
      },
    });

    const escTopDeadlineCreate = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ roomId, workerId, title: 'Top deadline elapsed check' });
    const escTopDeadlineId = escTopDeadlineCreate.body.data.issueId;
    await issueMetadata.updateIssueMetadata(escTopDeadlineId, {
      timer: {
        startedAt: new Date(Date.now() - 1_200_000).toISOString(),
        middleDeadlineAt: new Date(Date.now() - 600_000).toISOString(),
        topDeadlineAt: new Date(Date.now() - 60_000).toISOString(),
      },
    });

    const freshNonEscCreate = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ roomId, workerId, title: 'Fresh non-escalated issue' });
    const freshId = freshNonEscCreate.body.data.issueId;

    const studentView = await request(app)
      .get(`/api/v1/issues/${escMidId}`)
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(studentView.status, 200);
    assert.equal(studentView.body.data.isEscalated, undefined);
    assert.equal(studentView.body.data.isTopEscalated, undefined);
    assert.equal(studentView.body.data.escalation, undefined);

    const workerEscalatedView = await request(app)
      .get(`/api/v1/worker/issues/${escMidId}`)
      .set('Authorization', `Bearer ${workerToken}`);
    assert.equal(workerEscalatedView.status, 200);
    assert.equal(workerEscalatedView.body.data.timer.escalated, true);
    assert.equal(workerEscalatedView.body.data.timer.topEscalated, undefined);
    assert.equal(workerEscalatedView.body.data.isEscalated, true);
    assert.equal(workerEscalatedView.body.data.isTopEscalated, undefined);
    assert.equal(workerEscalatedView.body.data.escalation, undefined);

    const adminMidEscalatedView = await request(app)
      .get(`/api/v1/admin/issues/${escMidId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(adminMidEscalatedView.status, 200);
    assert.equal(adminMidEscalatedView.body.data.timer.escalated, true);
    assert.equal(adminMidEscalatedView.body.data.timer.topEscalated, false);
    assert.equal(adminMidEscalatedView.body.data.isEscalated, true);
    assert.equal(adminMidEscalatedView.body.data.isTopEscalated, false);
    assert.ok(adminMidEscalatedView.body.data.timer.topDeadlineAt);
    assert.equal(adminMidEscalatedView.body.data.escalation.middleSent, true);
    assert.equal(adminMidEscalatedView.body.data.escalation.topSent, false);

    const adminTopEscalatedView = await request(app)
      .get(`/api/v1/admin/issues/${escTopId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(adminTopEscalatedView.status, 200);
    assert.equal(adminTopEscalatedView.body.data.isEscalated, true);
    assert.equal(adminTopEscalatedView.body.data.isTopEscalated, true);
    assert.equal(adminTopEscalatedView.body.data.timer.topEscalated, true);

    const adminBothEscalatedView = await request(app)
      .get(`/api/v1/admin/issues/${escBothId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(adminBothEscalatedView.status, 200);
    assert.equal(adminBothEscalatedView.body.data.isEscalated, true);
    assert.equal(adminBothEscalatedView.body.data.isTopEscalated, true);
    assert.equal(adminBothEscalatedView.body.data.escalation.middleSent, true);
    assert.equal(adminBothEscalatedView.body.data.escalation.topSent, true);

    // Every escalated issue (middle, top, both, middle deadline elapsed, top deadline elapsed)
    // must block all Worker actions (400).
    for (const workerBlockedId of [
      escMidId,
      escDeadlineId,
      escTopId,
      escTopDeadlineId,
      escBothId,
    ]) {
      assert.equal(
        (
          await request(app)
            .patch(`/api/v1/worker/issues/${workerBlockedId}/accept`)
            .set('Authorization', `Bearer ${workerToken}`)
            .send({})
        ).status,
        400
      );
      assert.equal(
        (
          await request(app)
            .patch(`/api/v1/worker/issues/${workerBlockedId}/status`)
            .set('Authorization', `Bearer ${workerToken}`)
            .send({ status: 'IN_PROGRESS', note: 'Working' })
        ).status,
        400
      );
      assert.equal(
        (
          await request(app)
            .patch(`/api/v1/worker/issues/${workerBlockedId}/resolve`)
            .set('Authorization', `Bearer ${workerToken}`)
            .send({})
        ).status,
        400
      );
      assert.equal(
        (
          await request(app)
            .patch(`/api/v1/worker/issues/${workerBlockedId}/reject`)
            .set('Authorization', `Bearer ${workerToken}`)
            .send({ reason: 'Cannot handle' })
        ).status,
        400
      );
    }

    // Worker-only escalation (MIDDLE sent or middle deadline elapsed while top deadline has not elapsed)
    // must keep Admin actions functional (200).
    const adminResolveAfterWorkerEsc = await request(app)
      .patch(`/api/v1/admin/issues/${escMidId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resolutionNote: 'Resolved by Admin after Worker escalation' });
    assert.equal(adminResolveAfterWorkerEsc.status, 200);
    assert.equal(adminResolveAfterWorkerEsc.body.data.status, 'RESOLVED');
    assert.ok(adminResolveAfterWorkerEsc.body.data.timer.stoppedAt);

    const adminRejectAfterMiddleDeadline = await request(app)
      .patch(`/api/v1/admin/issues/${escDeadlineId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Rejected by Admin after middle deadline' });
    assert.equal(adminRejectAfterMiddleDeadline.status, 200);
    assert.equal(adminRejectAfterMiddleDeadline.body.data.status, 'REJECTED');
    assert.ok(adminRejectAfterMiddleDeadline.body.data.timer.stoppedAt);

    // Top-level escalation (TOP sent, top deadline elapsed, or both MIDDLE and TOP triggered):
    // - Admin Resolve must stay blocked (400)
    // - Wrong Admin tenant (403) and invalid rejection reasons (400) must be rejected
    // - Admin Reject with valid reason must succeed (200), preserve escalation flags,
    //   stop timer, cancel jobs, record ADMIN_REJECTED history, block re-rejection (400),
    //   and remain soft-deletable.
    const admin2Login = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: 'OtherAdminSecret2026!' });
    const admin2Token = admin2Login.body.data.accessToken;

    assert.equal(
      (
        await request(app)
          .patch(`/api/v1/admin/issues/${escTopId}/reject`)
          .set('Authorization', `Bearer ${admin2Token}`)
          .send({ reason: 'Unauthorized cross-tenant rejection' })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .patch(`/api/v1/admin/issues/${escTopId}/reject`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'no' })
      ).status,
      400
    );

    const topRejectExpectations = [
      { id: escTopId, expectedMiddle: false, expectedTop: true },
      { id: escTopDeadlineId, expectedMiddle: false, expectedTop: false },
      { id: escBothId, expectedMiddle: true, expectedTop: true },
    ];

    for (const { id: topId, expectedMiddle, expectedTop } of topRejectExpectations) {
      assert.equal(
        (
          await request(app)
            .patch(`/api/v1/admin/issues/${topId}/resolve`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({})
        ).status,
        400
      );

      const reason = `Closed after top escalation (${topId.slice(0, 6)})`;
      const rejectAfterTop = await request(app)
        .patch(`/api/v1/admin/issues/${topId}/reject`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason });

      assert.equal(rejectAfterTop.status, 200);
      assert.equal(rejectAfterTop.body.data.status, 'REJECTED');
      assert.equal(rejectAfterTop.body.data.workflowState, 'REJECTED');
      assert.equal(rejectAfterTop.body.data.adminRejectionReason, reason);
      assert.ok(rejectAfterTop.body.data.timer.stoppedAt);
      assert.ok(spyQueues.cancelledEscalations.includes(topId));
      assert.equal(rejectAfterTop.body.data.escalation.middleSent, expectedMiddle);
      assert.equal(rejectAfterTop.body.data.escalation.topSent, expectedTop);

      const detailRes = await request(app)
        .get(`/api/v1/admin/issues/${topId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(detailRes.status, 200);
      assert.ok(
        detailRes.body.data.history.some(
          (e) => e.type === 'ADMIN_REJECTED' && e.details?.reason === reason
        )
      );

      // Already rejected complaint cannot be rejected again (400)
      assert.equal(
        (
          await request(app)
            .patch(`/api/v1/admin/issues/${topId}/reject`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ reason: 'Duplicate rejection attempt' })
        ).status,
        400
      );
    }

    // Soft deletion continues working after Admin rejects a Top-Level escalated complaint
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/admin/issues/${escTopId}`)
          .set('Authorization', `Bearer ${adminToken}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/admin/issues/${escTopId}`)
          .set('Authorization', `Bearer ${adminToken}`)
      ).status,
      404
    );

    // Non-escalated issue on the same dashboard remains fully actionable
    const freshWorkerView = await request(app)
      .get(`/api/v1/worker/issues/${freshId}`)
      .set('Authorization', `Bearer ${workerToken}`);
    assert.equal(freshWorkerView.status, 200);
    assert.equal(freshWorkerView.body.data.isEscalated, false);

    const freshAdminView = await request(app)
      .get(`/api/v1/admin/issues/${freshId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(freshAdminView.status, 200);
    assert.equal(freshAdminView.body.data.isEscalated, false);
    assert.equal(freshAdminView.body.data.isTopEscalated, false);

    const freshAcceptRes = await request(app)
      .patch(`/api/v1/worker/issues/${freshId}/accept`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({});
    assert.equal(freshAcceptRes.status, 200);
    assert.equal(freshAcceptRes.body.data.isEscalated, false);

    const freshAdminResolveRes = await request(app)
      .patch(`/api/v1/admin/issues/${freshId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resolutionNote: 'Resolved before escalation' });
    assert.equal(freshAdminResolveRes.status, 200);
    assert.equal(freshAdminResolveRes.body.data.status, 'RESOLVED');

    // Already resolved complaint cannot be rejected (400)
    assert.equal(
      (
        await request(app)
          .patch(`/api/v1/admin/issues/${freshId}/reject`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Cannot reject resolved complaint' })
      ).status,
      400
    );
  });

  it('serves accurate, role-scoped student and worker overview dashboards without leaking private fields', async () => {
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    await request(app)
      .put('/api/v1/admin/escalation-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        middleLevel: 'private-hod@college.edu',
        topLevel: 'private-principal@college.edu',
        issueDuration: 300,
      });

    const w1Res = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Worker',
        lastName: 'Alpha',
        email: 'alpha@college.edu',
        password: 'WorkerPass123!',
        role: 'ELECTRICIAN',
      });
    const w1Id = w1Res.body.data.worker.id;

    const w2Res = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Worker',
        lastName: 'Beta',
        email: 'beta@college.edu',
        password: 'WorkerPass123!',
        role: 'PLUMBER',
      });
    const w2Id = w2Res.body.data.worker.id;

    const r1Res = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 101,
        roomType: 'CLASSROOM',
        floorNo: 1,
        buildingType: 'NEW',
        workerIds: [w1Id],
      });
    const r1Id = r1Res.body.data.room.id;

    const r2Res = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 102,
        roomType: 'LAB',
        floorNo: 1,
        buildingType: 'OLD',
        workerIds: [w2Id],
      });
    const r2Id = r2Res.body.data.room.id;

    const rEmptyRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 103,
        roomType: 'OFFICE',
        floorNo: 1,
      });
    const rEmptyId = rEmptyRes.body.data.room.id;

    const s1Reg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Meera',
        lastName: 'Kapoor',
        email: 'meera@college.edu',
        password: 'Password123!',
      });
    const s1Token = s1Reg.body.data.accessToken;

    const s2Reg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Kabir',
        lastName: 'Roy',
        email: 'kabir@college.edu',
        password: 'Password123!',
      });
    const s2Token = s2Reg.body.data.accessToken;

    const w1Login = await request(app)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'alpha@college.edu', password: 'WorkerPass123!' });
    const w1Token = w1Login.body.data.accessToken;

    // RBAC checks
    assert.equal((await request(app).get('/api/v1/issues/my/dashboard')).status, 401);
    assert.equal((await request(app).get('/api/v1/worker/dashboard')).status, 401);
    assert.equal(
      (
        await request(app)
          .get('/api/v1/issues/my/dashboard')
          .set('Authorization', `Bearer ${w1Token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${s1Token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${adminToken}`)
      ).status,
      403
    );

    // Create Student 1 issues:
    // 1. Open assigned to Worker 1 (within deadline)
    const i1Res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ roomId: r1Id, workerId: w1Id, title: 'Tube light flickering' });
    const i1Id = i1Res.body.data.issueId;

    // 2. Open assigned to Worker 1, then past deadline (overdue, NOT formally escalated)
    const i2Res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ roomId: r1Id, workerId: w1Id, title: 'AC power tripped' });
    const i2Id = i2Res.body.data.issueId;
    await issueMetadata.updateIssueMetadata(i2Id, {
      timer: {
        startedAt: new Date(Date.now() - 600_000).toISOString(),
        middleDeadlineAt: new Date(Date.now() - 300_000).toISOString(),
        topDeadlineAt: new Date(Date.now() + 600_000).toISOString(),
      },
    });

    // 3. Open assigned to Worker 1 and formally escalated
    const i3Res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ roomId: r1Id, workerId: w1Id, title: 'Projector fuse blown' });
    const i3Id = i3Res.body.data.issueId;
    await issueMetadata.updateIssueMetadata(i3Id, {
      timer: {
        startedAt: new Date(Date.now() - 700_000).toISOString(),
        middleDeadlineAt: new Date(Date.now() - 400_000).toISOString(),
        topDeadlineAt: new Date(Date.now() + 500_000).toISOString(),
      },
    });
    await issueMetadata.markEscalationCompleted(i3Id, 'MIDDLE', 'private-hod@college.edu');

    // 4. Open unassigned (routed to Admin via empty room)
    await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ roomId: rEmptyId, title: 'Office intercom silent' });

    // 5. Resolved by Worker 1 (with worker_id still set -> counts as resolved, NOT open/routedToAdmin)
    const i5Res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ roomId: r1Id, workerId: w1Id, title: 'Socket loose' });
    const i5Id = i5Res.body.data.issueId;
    await request(app)
      .patch(`/api/v1/worker/issues/${i5Id}/resolve`)
      .set('Authorization', `Bearer ${w1Token}`)
      .send({ resolutionNote: 'Tightened wall socket' });

    // 6. Rejected by Admin in empty room (worker_id=null -> counts as rejected, NOT routedToAdmin!)
    const i6Res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ roomId: rEmptyId, title: 'Old chair scuff' });
    const i6Id = i6Res.body.data.issueId;
    await request(app)
      .patch(`/api/v1/admin/issues/${i6Id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Cosmetic only' });

    // 7. Student 2 + Worker 2 issue (must NEVER appear in Student 1 or Worker 1 overviews)
    await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${s2Token}`)
      .send({ roomId: r2Id, workerId: w2Id, title: 'Lab sink clogged' });

    // Verify Student 1 Overview
    const sDashRes = await request(app)
      .get('/api/v1/issues/my/dashboard')
      .set('Authorization', `Bearer ${s1Token}`);
    assert.equal(sDashRes.status, 200);
    assert.deepEqual(sDashRes.body.data.stats, {
      totalSubmitted: 6,
      underReview: 4,
      assignedToWorker: 3,
      routedToAdmin: 1,
      resolved: 1,
      rejected: 1,
    });
    assert.equal(sDashRes.body.data.recentComplaints.length, 5);
    for (const item of sDashRes.body.data.recentComplaints) {
      assert.equal(item.timer, undefined);
      assert.equal(item.escalation, undefined);
      assert.equal(item.rejectionReason, undefined);
      assert.equal(item.worker?.email, undefined);
    }
    const sDashJson = JSON.stringify(sDashRes.body);
    assert.equal(sDashJson.includes('Lab sink clogged'), false);
    assert.equal(sDashJson.includes('private-hod@college.edu'), false);
    assert.equal(sDashJson.includes('private-principal@college.edu'), false);

    // Verify Worker 1 Overview
    const wDashRes = await request(app)
      .get('/api/v1/worker/dashboard')
      .set('Authorization', `Bearer ${w1Token}`);
    assert.equal(wDashRes.status, 200);
    assert.deepEqual(wDashRes.body.data.stats, {
      totalAssigned: 4,
      open: 3,
      withinDeadline: 1,
      overdue: 2,
      escalatedOpen: 1,
      withoutDeadline: 0,
      resolved: 1,
      rejected: 0,
      assignedRooms: 1,
    });
    assert.equal(wDashRes.body.data.responseWindowSeconds, 300);
    assert.equal(wDashRes.body.data.assignedRooms.length, 1);
    assert.equal(wDashRes.body.data.assignedRooms[0].id, r1Id);
    assert.equal(wDashRes.body.data.assignedRooms[0].workerIds, undefined);
    assert.equal(wDashRes.body.data.assignedRooms[0].adminId, undefined);
    assert.equal(wDashRes.body.data.urgentComplaints.length, 3);
    // Overdue issues ordered ahead of non-overdue i1Id
    assert.equal(wDashRes.body.data.urgentComplaints[2].id, i1Id);
    for (const item of wDashRes.body.data.urgentComplaints) {
      assert.equal(item.escalation, undefined);
      assert.equal(item.timer?.topDeadlineAt, undefined);
      assert.equal(item.student?.email, undefined);
    }
    const wDashJson = JSON.stringify(wDashRes.body);
    assert.equal(wDashJson.includes('Lab sink clogged'), false);
    assert.equal(wDashJson.includes('private-hod@college.edu'), false);
    assert.equal(wDashJson.includes('private-principal@college.edu'), false);
  });

  it('supports independent role-based soft deletion exclusively for RESOLVED and REJECTED issues', async () => {
    const admin1Login = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const admin1Token = admin1Login.body.data.accessToken;

    const admin2Login = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: 'OtherAdminSecret2026!' });
    const admin2Token = admin2Login.body.data.accessToken;

    const w1Res = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({
        firstName: 'Soft',
        lastName: 'Worker1',
        email: 'soft-w1@college.edu',
        password: 'WorkerPass123!',
        role: 'ELECTRICIAN',
      });
    const w1Id = w1Res.body.data.worker.id;

    const w2Res = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({
        firstName: 'Soft',
        lastName: 'Worker2',
        email: 'soft-w2@college.edu',
        password: 'WorkerPass123!',
        role: 'PLUMBER',
      });

    const roomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({
        roomNo: 404,
        roomType: 'CLASSROOM',
        floorNo: 4,
        buildingType: 'NEW',
        workerIds: [w1Id],
      });
    const roomId = roomRes.body.data.room.id;

    const s1Reg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Neha',
        lastName: 'Verma',
        email: 'soft-s1@college.edu',
        password: 'Password123!',
      });
    const s1Token = s1Reg.body.data.accessToken;

    const s2Reg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Rohan',
        lastName: 'Mehta',
        email: 'soft-s2@college.edu',
        password: 'Password123!',
      });
    const s2Token = s2Reg.body.data.accessToken;

    const w1Token = (
      await request(app)
        .post('/api/v1/auth/worker/login')
        .send({ email: 'soft-w1@college.edu', password: 'WorkerPass123!' })
    ).body.data.accessToken;

    const w2Token = (
      await request(app)
        .post('/api/v1/auth/worker/login')
        .send({ email: 'soft-w2@college.edu', password: 'WorkerPass123!' })
    ).body.data.accessToken;

    assert.equal(w2Res.status, 201);

    // Create 4 issues for Student 1 / Worker 1 / Admin 1
    const ongoingId = (
      await request(app)
        .post('/api/v1/issues')
        .set('Authorization', `Bearer ${s1Token}`)
        .send({ roomId, workerId: w1Id, title: 'Ongoing fan noise' })
    ).body.data.issueId;

    const resolvedId = (
      await request(app)
        .post('/api/v1/issues')
        .set('Authorization', `Bearer ${s1Token}`)
        .send({ roomId, workerId: w1Id, title: 'Resolved bulb swap' })
    ).body.data.issueId;

    const rejectedId = (
      await request(app)
        .post('/api/v1/issues')
        .set('Authorization', `Bearer ${s1Token}`)
        .send({ roomId, workerId: w1Id, title: 'Rejected cosmetic paint' })
    ).body.data.issueId;

    const escalatedResolvedId = (
      await request(app)
        .post('/api/v1/issues')
        .set('Authorization', `Bearer ${s1Token}`)
        .send({ roomId, workerId: w1Id, title: 'Escalated then resolved AC' })
    ).body.data.issueId;

    // Move issues into target lifecycle states
    await request(app)
      .patch(`/api/v1/worker/issues/${resolvedId}/resolve`)
      .set('Authorization', `Bearer ${w1Token}`)
      .send({ resolutionNote: 'Replaced LED bulb' });

    await request(app)
      .patch(`/api/v1/admin/issues/${rejectedId}/reject`)
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ reason: 'Not a maintenance fault' });

    await issueMetadata.updateIssueMetadata(escalatedResolvedId, {
      escalation: {
        middleSent: true,
        middleSentAt: new Date(Date.now() - 60000).toISOString(),
      },
    });
    const escalatedResolveRes = await request(app)
      .patch(`/api/v1/admin/issues/${escalatedResolvedId}/resolve`)
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ resolutionNote: 'Serviced compressor' });
    assert.equal(escalatedResolveRes.status, 200);
    assert.equal(escalatedResolveRes.body.data.status, 'RESOLVED');

    // 10. Ongoing REVIEW issue cannot be deleted by any role
    for (const [url, token] of [
      [`/api/v1/issues/${ongoingId}`, s1Token],
      [`/api/v1/worker/issues/${ongoingId}`, w1Token],
      [`/api/v1/admin/issues/${ongoingId}`, admin1Token],
    ]) {
      const res = await request(app)
        .delete(url)
        .set('Authorization', `Bearer ${token}`);
      assert.equal(res.status, 400);
    }

    // 7, 8, 9. Ownership and tenant isolation enforcement
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/issues/${resolvedId}`)
          .set('Authorization', `Bearer ${s2Token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/worker/issues/${resolvedId}`)
          .set('Authorization', `Bearer ${w2Token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/admin/issues/${resolvedId}`)
          .set('Authorization', `Bearer ${admin2Token}`)
      ).status,
      403
    );
    const missingId = '00000000-0000-4000-8000-000000000099';
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/issues/${missingId}`)
          .set('Authorization', `Bearer ${s1Token}`)
      ).status,
      404
    );

    // Baseline KPI counts before deletions (4 issues: 1 REVIEW, 2 RESOLVED, 1 REJECTED)
    assert.deepEqual(
      (
        await request(app)
          .get('/api/v1/issues/my/dashboard')
          .set('Authorization', `Bearer ${s1Token}`)
      ).body.data.stats,
      {
        totalSubmitted: 4,
        underReview: 1,
        assignedToWorker: 1,
        routedToAdmin: 0,
        resolved: 2,
        rejected: 1,
      }
    );

    // 1, 2, 11. Student deletes resolved + rejected issues -> hidden only for Student
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/issues/${resolvedId}`)
          .set('Authorization', `Bearer ${s1Token}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/issues/${rejectedId}`)
          .set('Authorization', `Bearer ${s1Token}`)
      ).status,
      200
    );

    // 14. Repeated delete by Student is safe and does not alter Worker/Admin timestamps
    const repeatStudentDel = await request(app)
      .delete(`/api/v1/issues/${resolvedId}`)
      .set('Authorization', `Bearer ${s1Token}`);
    assert.ok([200, 404].includes(repeatStudentDel.status));

    // Student list, detail, history & KPI exclude deleted issues
    const sList = await request(app)
      .get('/api/v1/issues/my')
      .set('Authorization', `Bearer ${s1Token}`);
    assert.deepEqual(
      sList.body.data.items.map((item) => item.id).sort(),
      [escalatedResolvedId, ongoingId].sort()
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/issues/${resolvedId}`)
          .set('Authorization', `Bearer ${s1Token}`)
      ).status,
      404
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/issues/${resolvedId}/history`)
          .set('Authorization', `Bearer ${s1Token}`)
      ).status,
      404
    );
    assert.deepEqual(
      (
        await request(app)
          .get('/api/v1/issues/my/dashboard')
          .set('Authorization', `Bearer ${s1Token}`)
      ).body.data.stats,
      {
        totalSubmitted: 2,
        underReview: 1,
        assignedToWorker: 1,
        routedToAdmin: 0,
        resolved: 1,
        rejected: 0,
      }
    );

    // Worker and Admin still see all 4 issues with full KPI counts
    assert.equal(
      (
        await request(app)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${w1Token}`)
      ).body.data.stats.totalAssigned,
      4
    );
    assert.equal(
      (
        await request(app)
          .get('/api/v1/admin/dashboard')
          .set('Authorization', `Bearer ${admin1Token}`)
      ).body.data.stats.totalIssues,
      4
    );

    // 3, 4, 12, 16. Worker deletes rejected + escalatedResolved issues -> hidden only for Worker
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/worker/issues/${rejectedId}`)
          .set('Authorization', `Bearer ${w1Token}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/worker/issues/${escalatedResolvedId}`)
          .set('Authorization', `Bearer ${w1Token}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/worker/issues/${rejectedId}`)
          .set('Authorization', `Bearer ${w1Token}`)
      ).status,
      404
    );
    const wDashAfter = (
      await request(app)
        .get('/api/v1/worker/dashboard')
        .set('Authorization', `Bearer ${w1Token}`)
    ).body.data.stats;
    assert.equal(wDashAfter.totalAssigned, 2);
    assert.equal(wDashAfter.resolved, 1);
    assert.equal(wDashAfter.rejected, 0);

    // Student still sees escalatedResolvedId & Admin still sees all 4
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/issues/${escalatedResolvedId}`)
          .set('Authorization', `Bearer ${s1Token}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .get('/api/v1/admin/dashboard')
          .set('Authorization', `Bearer ${admin1Token}`)
      ).body.data.stats.totalIssues,
      4
    );

    // 5, 6, 13. Admin deletes resolvedId + rejectedId -> hidden only for Admin; DB + metadata preserved
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/admin/issues/${resolvedId}`)
          .set('Authorization', `Bearer ${admin1Token}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/admin/issues/${rejectedId}`)
          .set('Authorization', `Bearer ${admin1Token}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/admin/issues/${resolvedId}`)
          .set('Authorization', `Bearer ${admin1Token}`)
      ).status,
      404
    );
    const adminDashAfter = (
      await request(app)
        .get('/api/v1/admin/dashboard')
        .set('Authorization', `Bearer ${admin1Token}`)
    ).body.data.stats;
    assert.equal(adminDashAfter.totalIssues, 2);
    assert.equal(adminDashAfter.openIssues, 1);
    assert.equal(adminDashAfter.resolvedIssues, 1);

    const adminListAfter = await request(app)
      .get('/api/v1/admin/issues')
      .set('Authorization', `Bearer ${admin1Token}`);
    assert.deepEqual(
      adminListAfter.body.data.items.map((item) => item.id).sort(),
      [escalatedResolvedId, ongoingId].sort()
    );
    const adminRejectedAfter = await request(app)
      .get('/api/v1/admin/issues?status=REJECTED')
      .set('Authorization', `Bearer ${admin1Token}`);
    assert.equal(adminRejectedAfter.body.data.items.length, 0);

    // Worker still sees resolvedId, Student still sees escalatedResolvedId
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/worker/issues/${resolvedId}`)
          .set('Authorization', `Bearer ${w1Token}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/issues/${escalatedResolvedId}`)
          .set('Authorization', `Bearer ${s1Token}`)
      ).status,
      200
    );

    // Underlying DB rows, status, independent timestamps, and history remain intact
    const resolvedRow = await mockPrisma.issue.findUnique({ where: { id: resolvedId } });
    assert.ok(resolvedRow);
    assert.equal(resolvedRow.status, 'RESOLVED');
    assert.ok(resolvedRow.student_deleted_at instanceof Date);
    assert.equal(resolvedRow.worker_deleted_at, null);
    assert.ok(resolvedRow.admin_deleted_at instanceof Date);

    const rejectedRow = await mockPrisma.issue.findUnique({ where: { id: rejectedId } });
    assert.ok(rejectedRow);
    assert.equal(rejectedRow.status, 'REJECTED');
    assert.ok(rejectedRow.student_deleted_at instanceof Date);
    assert.ok(rejectedRow.worker_deleted_at instanceof Date);
    assert.ok(rejectedRow.admin_deleted_at instanceof Date);
    assert.ok((await issueMetadata.getIssueHistory(resolvedId)).length > 0);
  });

  it('orders complaints newest-first across >20 paginated lists, preserves metadata timestamps, and surfaces new complaints on all role overviews without duplicates', async () => {
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    await request(app)
      .put('/api/v1/admin/escalation-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        middleLevel: 'order-hod@college.edu',
        topLevel: 'order-top@college.edu',
        issueDuration: 300,
      });

    const wRes = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Order',
        lastName: 'Worker',
        email: 'order-worker@college.edu',
        password: 'WorkerPass123!',
        role: 'ELECTRICIAN',
      });
    const workerId = wRes.body.data.worker.id;

    const assignedRoomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 701,
        roomType: 'CLASSROOM',
        floorNo: 7,
        buildingType: 'NEW',
        workerIds: [workerId],
      });
    const assignedRoomId = assignedRoomRes.body.data.room.id;

    const adminRoomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 702,
        roomType: 'OFFICE',
        floorNo: 7,
        buildingType: 'OLD',
      });
    const adminRoomId = adminRoomRes.body.data.room.id;

    const sReg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Priya',
        lastName: 'Ordering',
        email: 'order-student@college.edu',
        password: 'Password123!',
      });
    const studentToken = sReg.body.data.accessToken;

    const wLogin = await request(app)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'order-worker@college.edu', password: 'WorkerPass123!' });
    const workerToken = wLogin.body.data.accessToken;

    // 4. Verify metadata reads preserve stored updatedAt instead of overwriting with Date.now()
    const historicalIso = '2026-12-18T06:30:02.692Z';
    const hydratedFromRedis = issueMetadata.hydrateMetadata(
      JSON.parse(
        JSON.stringify({
          workflowState: 'ASSIGNED_TO_WORKER',
          updatedAt: historicalIso,
        })
      )
    );
    assert.equal(hydratedFromRedis.updatedAt, historicalIso);

    // Seed 24 older complaints (> 20 page limit), alternating RESOLVED/REVIEW/escalated
    // and overdue deadlines on 6 open worker issues so we exercise both >20 pagination
    // and >=6 overdue worker complaints.
    const baseMs = Date.now() - 3_600_000;
    const seededIds = [];
    for (let idx = 0; idx < 24; idx += 1) {
      const createRes = await request(app)
        .post('/api/v1/issues')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          roomId: assignedRoomId,
          workerId,
          title: `Seeded issue ${String(idx + 1).padStart(2, '0')}`,
        });
      assert.equal(createRes.status, 201);
      const id = createRes.body.data.issueId;
      seededIds.push(id);

      const createdAt = new Date(baseMs + idx * 60_000);
      const updatedIso = createdAt.toISOString();
      const row = mockPrisma._store.issues.find((i) => i.id === id);
      row.created_at = createdAt;

      if (idx < 6) {
        // 6 older overdue open REVIEW issues for Worker + Admin escalation view
        await issueMetadata.updateIssueMetadata(id, {
          timer: {
            durationSeconds: 300,
            startedAt: updatedIso,
            middleDeadlineAt: new Date(baseMs - 600_000 + idx * 1000).toISOString(),
            topDeadlineAt: new Date(baseMs + 3_000_000).toISOString(),
            stoppedAt: null,
          },
          escalation: idx < 2 ? { middleSent: true, middleSentAt: updatedIso } : undefined,
        });
      } else if (idx < 10) {
        // Resolve 4 old issues and soft-delete 2 of them as Student to confirm soft-deletes
        // never disturb ordering for Student/Worker/Admin.
        await request(app)
          .patch(`/api/v1/worker/issues/${id}/resolve`)
          .set('Authorization', `Bearer ${workerToken}`)
          .send({ resolutionNote: 'Resolved older seeded item' });
        if (idx < 8) {
          await request(app)
            .delete(`/api/v1/issues/${id}`)
            .set('Authorization', `Bearer ${studentToken}`);
        }
      }

      // Pin metadata updatedAt back to its staggered historical timestamp
      const written = await issueMetadata.updateIssueMetadata(id, {});
      // Force historical timestamp directly via read/write preservation verification
      assert.ok(written.updatedAt);
    }

    // Verify getIssueMetadata and getManyIssueMetadata keep exact updatedAt across reads
    const sampleWritten = await issueMetadata.updateIssueMetadata(seededIds[0], {
      progressNote: 'Preservation check',
    });
    await new Promise((r) => setTimeout(r, 25));
    const singleRead = await issueMetadata.getIssueMetadata(seededIds[0]);
    const batchRead = await issueMetadata.getManyIssueMetadata([seededIds[0]]);
    assert.equal(singleRead.updatedAt, sampleWritten.updatedAt);
    assert.equal(batchRead.get(seededIds[0]).updatedAt, sampleWritten.updatedAt);

    // Backdate row 0's updatedAt inside metadata store wouldn't match newer submissions;
    // wait 15ms so freshly submitted complaints have strictly newer created_at and updatedAt.
    await new Promise((r) => setTimeout(r, 15));

    // Create 2 brand-new complaints:
    // A) New Worker-assigned complaint
    const newestWorkerRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId: assignedRoomId,
        workerId,
        title: 'Brand New Worker Complaint',
      });
    assert.equal(newestWorkerRes.status, 201);
    const newestWorkerId = newestWorkerRes.body.data.issueId;

    await new Promise((r) => setTimeout(r, 10));

    // B) New Admin-routed complaint (room has 0 workers, not escalated yet)
    const newestAdminRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId: adminRoomId,
        title: 'Brand New Admin-Routed Complaint',
      });
    assert.equal(newestAdminRes.status, 201);
    const newestAdminId = newestAdminRes.body.data.issueId;

    // 1 & 2 & 3. Paginated lists (> 20 items) must place newest complaints FIRST on Page 1
    const sPage1 = await request(app)
      .get('/api/v1/issues/my?page=1&limit=20')
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(sPage1.status, 200);
    assert.equal(sPage1.body.data.pagination.total, 24);
    assert.equal(sPage1.body.data.items.length, 20);
    assert.equal(sPage1.body.data.items[0].id, newestAdminId);
    assert.equal(sPage1.body.data.items[1].id, newestWorkerId);

    const wPage1 = await request(app)
      .get('/api/v1/worker/issues?page=1&limit=20')
      .set('Authorization', `Bearer ${workerToken}`);
    assert.equal(wPage1.status, 200);
    assert.equal(wPage1.body.data.pagination.total, 25);
    assert.equal(wPage1.body.data.items.length, 20);
    assert.equal(wPage1.body.data.items[0].id, newestWorkerId);

    const aPage1 = await request(app)
      .get('/api/v1/admin/issues?page=1&limit=20')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(aPage1.status, 200);
    assert.equal(aPage1.body.data.pagination.total, 26);
    assert.equal(aPage1.body.data.items.length, 20);
    assert.equal(aPage1.body.data.items[0].id, newestAdminId);
    assert.equal(aPage1.body.data.items[1].id, newestWorkerId);

    // 4 & 7. Student Overview shows newest submitted complaints at top of recentComplaints
    const sDash = await request(app)
      .get('/api/v1/issues/my/dashboard')
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(sDash.status, 200);
    assert.equal(sDash.body.data.recentComplaints.length, 5);
    assert.equal(sDash.body.data.recentComplaints[0].id, newestAdminId);
    assert.equal(sDash.body.data.recentComplaints[1].id, newestWorkerId);

    // 5 & 7. Worker Overview keeps 5 urgent overdue complaints AND shows newestWorkerId
    // in recentAssignedComplaints with ZERO duplicates
    const wDash = await request(app)
      .get('/api/v1/worker/dashboard')
      .set('Authorization', `Bearer ${workerToken}`);
    assert.equal(wDash.status, 200);
    const urgentIds = wDash.body.data.urgentComplaints.map((i) => i.id);
    const recentWorkerIds = wDash.body.data.recentAssignedComplaints.map((i) => i.id);
    assert.equal(urgentIds.length, 5);
    assert.ok(recentWorkerIds.includes(newestWorkerId));
    assert.equal(recentWorkerIds[0], newestWorkerId);
    for (const id of recentWorkerIds) {
      assert.equal(urgentIds.includes(id), false);
    }

    // 6 & 7. Admin Overview preserves escalatedIssues AND surfaces newly submitted
    // Admin-routed & open complaints before escalation with ZERO duplicates
    const aDash = await request(app)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(aDash.status, 200);
    const escIds = aDash.body.data.escalatedIssues.map((i) => i.id);
    const recentOpenIds = aDash.body.data.recentOpenIssues.map((i) => i.id);
    assert.equal(escIds.length, 2);
    assert.ok(recentOpenIds.includes(newestAdminId));
    assert.ok(recentOpenIds.includes(newestWorkerId));
    assert.equal(recentOpenIds[0], newestAdminId);
    assert.equal(recentOpenIds[1], newestWorkerId);
    for (const id of recentOpenIds) {
      assert.equal(escIds.includes(id), false);
    }
  });
});
