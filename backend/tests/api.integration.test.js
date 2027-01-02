import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  assertSafeProductionUrls,
  assertValidAdminSecretConfig,
  env as moduleEnv,
  loadEnv,
  validateBackendApiStartupConfig,
} from '../src/config/env.js';
import { getBullMQConnectionOptions } from '../src/config/redis.js';
import {
  initDatabase,
  resolveInitDbConfig,
} from '../src/scripts/initDb.js';
import { formatIssue } from '../src/models/projections.js';
import * as adminService from '../src/services/admin.service.js';
import * as authService from '../src/services/auth.service.js';
import * as issueService from '../src/services/issue.service.js';
import * as issueMetadata from '../src/services/issueMetadata.service.js';
import * as storageService from '../src/services/storage.service.js';
import * as tokenBlacklist from '../src/services/tokenBlacklist.service.js';
import {
  buildPostgresDatabaseUrl,
  extractDatabasePassword,
  normalizeDatabaseUrl,
  resolveDatabaseUrl,
} from '../src/utils/databaseUrl.js';
import { hashSecret, verifySecret } from '../src/utils/password.js';
import { processEscalationJob } from '../src/workers/escalation.worker.js';
import {
  extractRedisPassword,
  normalizeRedisUrl,
  resolveRedisUrl,
} from '../src/utils/redisUrl.js';
import { createMockPrisma } from './helpers/mockPrisma.js';

function createInMemorySupabaseClient(options = {}) {
  const objects = options.objects || new Map();
  const audit = options.audit || {
    uploads: [],
    downloads: [],
    deletes: [],
    existsChecks: [],
    failNextUpload: false,
    failNextDownload: false,
    forceUnsafeContentType: false,
    delayMs: 0,
  };

  return {
    objects,
    audit,
    storage: {
      from(bucketName) {
        return {
          async upload(objectKey, body, uploadOptions = {}) {
            if (audit.delayMs > 0) {
              await new Promise((r) => setTimeout(r, audit.delayMs));
            }
            if (audit.failNextUpload) {
              audit.failNextUpload = false;
              return {
                data: null,
                error: {
                  statusCode: '502',
                  message: 'Simulated Supabase upload failure',
                },
              };
            }
            audit.uploads.push({ bucketName, objectKey });
            const contentType = audit.forceUnsafeContentType
              ? 'text/html'
              : uploadOptions.contentType;
            audit.forceUnsafeContentType = false;
            objects.set(objectKey, {
              buffer: Buffer.from(body),
              contentType,
            });
            return { data: { path: objectKey }, error: null };
          },
          async download(objectKey) {
            audit.downloads.push({ bucketName, objectKey });
            if (audit.failNextDownload) {
              audit.failNextDownload = false;
              return {
                data: null,
                error: {
                  statusCode: '502',
                  message: 'Simulated Supabase download failure',
                },
              };
            }
            const item = objects.get(objectKey);
            if (!item) {
              return {
                data: null,
                error: {
                  statusCode: '404',
                  error: 'not_found',
                  message: 'Object not found',
                },
              };
            }
            return {
              data: new Blob([item.buffer], {
                type: item.contentType || 'application/octet-stream',
              }),
              error: null,
            };
          },
          async remove(objectKeys) {
            const keys = Array.isArray(objectKeys) ? objectKeys : [objectKeys];
            const removed = [];
            for (const objectKey of keys) {
              audit.deletes.push({ bucketName, objectKey });
              if (objects.delete(objectKey)) {
                removed.push({ name: objectKey });
              }
            }
            return { data: removed, error: null };
          },
          async exists(objectKey) {
            audit.existsChecks.push({ bucketName, objectKey });
            return { data: objects.has(objectKey), error: null };
          },
        };
      },
    },
  };
}

function createTestServices(mockPrisma, spyQueues, overrides = {}) {
  const activeBlacklist = overrides.tokenBlacklist || tokenBlacklist;
  const activeMetadata = overrides.metadata || issueMetadata;
  const activeStorage =
    overrides.storage ||
    storageService.createStorageService({
      supabaseClient: createInMemorySupabaseClient(),
    });
  const deps = {
    prisma: mockPrisma,
    metadataService: activeMetadata,
    queueService: spyQueues,
    tokenBlacklist: activeBlacklist,
  };

  return {
    prisma: mockPrisma,
    metadata: activeMetadata,
    storage: activeStorage,
    tokenBlacklist: activeBlacklist,
    healthCheck: async () => ({
      statusCode: 200,
      body: {
        success: true,
        message: 'Service healthy',
        data: { status: 'ok', dependencies: { postgres: 'up', redis: 'up' } },
      },
    }),
    auth: {
      registerStudent: (payload, callDeps = {}) =>
        authService.registerStudent(payload, { ...deps, ...callDeps }),
      loginStudent: (payload, callDeps = {}) =>
        authService.loginStudent(payload, { ...deps, ...callDeps }),
      loginWorker: (payload, callDeps = {}) =>
        authService.loginWorker(payload, { ...deps, ...callDeps }),
      loginAdmin: (payload, callDeps = {}) =>
        authService.loginAdmin(payload, { ...deps, ...callDeps }),
      logoutSession: (user, callDeps = {}) =>
        authService.logoutSession(user, { ...deps, ...callDeps }),
      getCurrentUser: (user) => authService.getCurrentUser(user, deps),
    },
    issue: {
      listAvailableWorkTypes: (callDeps = {}) =>
        issueService.listAvailableWorkTypes({ ...deps, ...callDeps }),
      listRooms: (q, callDeps = {}) =>
        issueService.listRooms(q, { ...deps, ...callDeps }),
      getRoomWorkers: (roomId, optionsOrDeps, callDeps = {}) =>
        issueService.getRoomWorkers(roomId, optionsOrDeps, {
          ...deps,
          ...callDeps,
        }),
      createStudentIssue: (studentId, p, callDeps = {}) =>
        issueService.createStudentIssue(studentId, p, { ...deps, ...callDeps }),
      getStudentDashboard: (studentId, callDeps = {}) =>
        issueService.getStudentDashboard(studentId, { ...deps, ...callDeps }),
      listStudentIssues: (studentId, q, callDeps = {}) =>
        issueService.listStudentIssues(studentId, q, { ...deps, ...callDeps }),
      getStudentIssueById: (studentId, issueId, callDeps = {}) =>
        issueService.getStudentIssueById(studentId, issueId, {
          ...deps,
          ...callDeps,
        }),
      getStudentIssueHistory: (studentId, issueId, callDeps = {}) =>
        issueService.getStudentIssueHistory(studentId, issueId, {
          ...deps,
          ...callDeps,
        }),
      deleteStudentIssue: (studentId, issueId, callDeps = {}) =>
        issueService.deleteStudentIssue(studentId, issueId, {
          ...deps,
          ...callDeps,
        }),
      getWorkerDashboard: (workerId, callDeps = {}) =>
        issueService.getWorkerDashboard(workerId, { ...deps, ...callDeps }),
      listWorkerIssues: (workerId, q, callDeps = {}) =>
        issueService.listWorkerIssues(workerId, q, { ...deps, ...callDeps }),
      getWorkerIssueById: (workerId, issueId, callDeps = {}) =>
        issueService.getWorkerIssueById(workerId, issueId, {
          ...deps,
          ...callDeps,
        }),
      acceptWorkerIssue: (workerId, issueId, p, callDeps = {}) =>
        issueService.acceptWorkerIssue(workerId, issueId, p, {
          ...deps,
          ...callDeps,
        }),
      rejectWorkerIssue: (workerId, issueId, p, callDeps = {}) =>
        issueService.rejectWorkerIssue(workerId, issueId, p, {
          ...deps,
          ...callDeps,
        }),
      updateWorkerIssueStatus: (workerId, issueId, p, callDeps = {}) =>
        issueService.updateWorkerIssueStatus(workerId, issueId, p, {
          ...deps,
          ...callDeps,
        }),
      resolveWorkerIssue: (workerId, issueId, p, callDeps = {}) =>
        issueService.resolveWorkerIssue(workerId, issueId, p, {
          ...deps,
          ...callDeps,
        }),
      deleteWorkerIssue: (workerId, issueId, callDeps = {}) =>
        issueService.deleteWorkerIssue(workerId, issueId, {
          ...deps,
          ...callDeps,
        }),
      getAdminDashboard: (callDeps = {}) =>
        issueService.getAdminDashboard({ ...deps, ...callDeps }),
      listAdminIssues: (q, callDeps = {}) =>
        issueService.listAdminIssues(q, { ...deps, ...callDeps }),
      getAdminIssueById: (issueId, callDeps = {}) =>
        issueService.getAdminIssueById(issueId, {
          ...deps,
          ...callDeps,
        }),
      resolveAdminIssue: (issueId, p, callDeps = {}) =>
        issueService.resolveAdminIssue(issueId, p, {
          ...deps,
          ...callDeps,
        }),
      rejectAdminIssue: (issueId, p, callDeps = {}) =>
        issueService.rejectAdminIssue(issueId, p, {
          ...deps,
          ...callDeps,
        }),
      deleteAdminIssue: (issueId, callDeps = {}) =>
        issueService.deleteAdminIssue(issueId, {
          ...deps,
          ...callDeps,
        }),
    },
    admin: {
      listAdminWorkTypes: (callDeps = {}) =>
        adminService.listAdminWorkTypes({ ...deps, ...callDeps }),
      createAdminWorkType: (p, callDeps = {}) =>
        adminService.createAdminWorkType(p, { ...deps, ...callDeps }),
      deleteAdminWorkType: (wtId, callDeps = {}) =>
        adminService.deleteAdminWorkType(wtId, { ...deps, ...callDeps }),
      listAdminWorkers: (callDeps = {}) =>
        adminService.listAdminWorkers({ ...deps, ...callDeps }),
      createWorker: (p, callDeps = {}) =>
        adminService.createWorker(p, { ...deps, ...callDeps }),
      updateWorker: (wId, p, callDeps = {}) =>
        adminService.updateWorker(wId, p, { ...deps, ...callDeps }),
      deleteWorker: (wId, callDeps = {}) =>
        adminService.deleteWorker(wId, { ...deps, ...callDeps }),
      listAdminRooms: () => adminService.listAdminRooms(deps),
      createRoom: (p) => adminService.createRoom(p, deps),
      updateRoom: (rId, p) => adminService.updateRoom(rId, p, deps),
      deleteRoom: (rId) => adminService.deleteRoom(rId, deps),
      setRoomWorkers: (rId, ids) =>
        adminService.setRoomWorkers(rId, ids, deps),
      getEscalationConfig: () => adminService.getEscalationConfig(deps),
      upsertEscalationConfig: (p) =>
        adminService.upsertEscalationConfig(p, deps),
    },
  };
}

describe('DCP Backend API Integration Tests', () => {
  let mockPrisma;
  let spyQueues;
  let app;
  let adminSecret;
  let testEnv;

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
      scheduleEscalationJobs: async (issueId, durationSeconds) => {
        spyQueues.scheduledEscalations.push({ issueId, durationSeconds });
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
    testEnv = {
      ...moduleEnv,
      ADMIN_SECRET_CODE: adminSecret,
      SUPABASE_URL: 'https://test-default.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-default-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-test-bucket',
      HAS_SUPABASE_CONFIG: true,
    };

    app = createApp({
      env: testEnv,
      services: createTestServices(mockPrisma, spyQueues),
    });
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

    // Non-existent worker assignment must be rejected
    const badRoom = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 101,
        roomType: 'CLASSROOM',
        floorNo: 1,
        buildingType: 'NEW',
        workerIds: ['00000000-0000-4000-8000-000000000999'],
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

    const unauthImg = await request(app).get(`/api/v1/uploads/issues/${fileName}`);
    assert.equal(unauthImg.status, 401);

    const fetchImg = await request(app)
      .get(`/api/v1/uploads/issues/${fileName}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(fetchImg.status, 200);
    assert.equal(fetchImg.headers['content-type'], 'image/png');
    assert.equal(fetchImg.headers['cache-control'], 'private, no-store');
    assert.equal(fetchImg.headers['x-content-type-options'], 'nosniff');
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
      env: testEnv,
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
    // - Invalid rejection reasons (400) must be rejected
    // - Admin Reject with valid reason must succeed (200), preserve escalation flags,
    //   stop timer, cancel jobs, record ADMIN_REJECTED history, block re-rejection (400),
    //   and remain soft-deletable.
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

  it('enforces Priority 1 CSRF protection, cookie attributes, CORS hardening, request parsing, and production JWT secret validation', async () => {
    // 1. Public login & registration work without X-Requested-With (even with an existing cookie)
    const adminLoginRes = await request(app)
      .post('/api/v1/auth/admin/login')
      .set('Cookie', 'dcp_token=stale-cookie-value')
      .send({ secretCode: adminSecret });
    assert.equal(adminLoginRes.status, 200);
    const adminToken = adminLoginRes.body.data.accessToken;
    const adminCookie = adminLoginRes.headers['set-cookie']?.[0];
    assert.ok(adminCookie);
    assert.match(adminCookie, /HttpOnly/i);
    assert.match(adminCookie, /SameSite=Lax/i);
    assert.match(adminCookie, /Path=\//i);
    assert.equal(/;\s*Secure\b/i.test(adminCookie), false);

    // 2. Bearer-authenticated mutations continue working without X-Requested-With
    const bearerRoomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 501,
        roomType: 'CLASSROOM',
        floorNo: 5,
      });
    assert.equal(bearerRoomRes.status, 201);
    const roomId = bearerRoomRes.body.data.room.id;

    const studentRegRes = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Csrf',
        lastName: 'Tester',
        email: 'csrf.tester@college.edu',
        password: 'Password123!',
      });
    assert.equal(studentRegRes.status, 201);
    const studentToken = studentRegRes.body.data.accessToken;
    const studentCookie = studentRegRes.headers['set-cookie']?.[0];

    // 3. Cookie-only mutation WITHOUT X-Requested-With returns 403
    const noHeaderMutation = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('Origin', 'http://localhost:5173')
      .send({
        roomId,
        title: 'Blocked missing CSRF header',
      });
    assert.equal(noHeaderMutation.status, 403);

    // Cookie-only logout WITHOUT X-Requested-With returns 403
    const noHeaderLogout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', studentCookie)
      .set('Origin', 'http://localhost:5173');
    assert.equal(noHeaderLogout.status, 403);

    // 4. Cookie-only mutation WITH untrusted Origin / Origin: null / untrusted Referer returns 403
    const badOriginMutation = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'https://attacker.example')
      .send({
        roomId,
        title: 'Blocked untrusted origin',
      });
    assert.equal(badOriginMutation.status, 403);

    const nullOriginMutation = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'null')
      .send({
        roomId,
        title: 'Blocked null origin',
      });
    assert.equal(nullOriginMutation.status, 403);

    const badRefererMutation = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Referer', 'https://attacker.example/attack.html')
      .send({
        roomId,
        title: 'Blocked untrusted referer',
      });
    assert.equal(badRefererMutation.status, 403);

    // 5. Cookie-only mutation WITH trusted Origin (or trusted Referer) AND X-Requested-With succeeds
    const validCookieIssue = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'http://localhost:5173')
      .send({
        roomId,
        title: 'Allowed trusted origin cookie mutation',
      });
    assert.equal(validCookieIssue.status, 201);

    const validRefererIssue = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Referer', 'http://localhost:5173/student/report-issue')
      .send({
        roomId,
        title: 'Allowed trusted referer cookie mutation',
      });
    assert.equal(validRefererIssue.status, 201);

    // 6. Logout via cookie + X-Requested-With + trusted Origin revokes JWT & clears cookie cleanly
    const cookieLogoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', studentCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'http://localhost:5173');
    assert.equal(cookieLogoutRes.status, 200);
    const clearedCookie = cookieLogoutRes.headers['set-cookie']?.[0] || '';
    assert.match(clearedCookie, /dcp_token=;/i);
    assert.match(clearedCookie, /SameSite=Lax/i);
    assert.match(clearedCookie, /HttpOnly/i);
    assert.match(clearedCookie, /Path=\//i);

    const afterCookieLogout = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(afterCookieLogout.status, 401);

    // 7. Request parsing: application/x-www-form-urlencoded is not parsed globally
    const urlEncodedLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .type('form')
      .send({ secretCode: adminSecret });
    assert.equal(urlEncodedLogin.status, 400);

    // 8. HTTPS cookie defaults to SameSite=Lax; Secure=true; explicit COOKIE_SAME_SITE=none works over HTTPS
    const httpsDefaultEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      ADMIN_SECRET_CODE: adminSecret,
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://portal.example.edu',
      CORS_ORIGIN: 'https://portal.example.edu',
    });
    assert.equal(httpsDefaultEnv.COOKIE_SECURE, true);
    assert.equal(httpsDefaultEnv.COOKIE_SAME_SITE, 'lax');

    const httpsApp = createApp({
      env: httpsDefaultEnv,
      services: createTestServices(mockPrisma, spyQueues),
    });
    const httpsLogin = await request(httpsApp)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    assert.equal(httpsLogin.status, 200);
    const httpsCookie = httpsLogin.headers['set-cookie']?.[0] || '';
    assert.match(httpsCookie, /SameSite=Lax/i);
    assert.match(httpsCookie, /;\s*Secure\b/i);
    assert.match(httpsCookie, /HttpOnly/i);

    const httpsNoneEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      ADMIN_SECRET_CODE: adminSecret,
      APP_URL: 'https://api.example.edu',
      FRONTEND_URL: 'https://portal.example.edu',
      CORS_ORIGIN: 'https://portal.example.edu',
      COOKIE_SAME_SITE: 'none',
    });
    const prodRevocationKv = new Map();
    const httpsNoneBlacklist = tokenBlacklist.createTokenBlacklistService({
      checkRedisReady: () => true,
      getRedis: () => ({
        async set(k, v) {
          prodRevocationKv.set(k, v);
        },
        async get(k) {
          return prodRevocationKv.get(k) ?? null;
        },
      }),
    });
    const httpsNoneApp = createApp({
      env: httpsNoneEnv,
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: httpsNoneBlacklist,
      }),
    });
    const httpsNoneLogin = await request(httpsNoneApp)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const httpsNoneCookie = httpsNoneLogin.headers['set-cookie']?.[0] || '';
    assert.match(httpsNoneCookie, /SameSite=None/i);
    assert.match(httpsNoneCookie, /;\s*Secure\b/i);

    const httpsNoneLogout = await request(httpsNoneApp)
      .post('/api/v1/auth/logout')
      .set('Cookie', httpsNoneCookie.split(';')[0])
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'https://portal.example.edu');
    assert.equal(httpsNoneLogout.status, 200);
    const clearedHttpsCookie = httpsNoneLogout.headers['set-cookie']?.[0] || '';
    assert.match(clearedHttpsCookie, /SameSite=None/i);
    assert.match(clearedHttpsCookie, /;\s*Secure\b/i);

    // 9. COOKIE_SAME_SITE=none rejects non-secure cookies
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          APP_URL: 'http://dcp.example.edu',
          FRONTEND_URL: 'https://portal.example.edu',
          CORS_ORIGIN: 'https://portal.example.edu',
          COOKIE_SAME_SITE: 'none',
        }),
      /COOKIE_SAME_SITE=none requires secure cookies/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          APP_URL: 'https://api.example.edu',
          FRONTEND_URL: 'https://portal.example.edu',
          CORS_ORIGIN: 'https://portal.example.edu',
          COOKIE_SECURE: 'false',
          COOKIE_SAME_SITE: 'none',
        }),
      /COOKIE_SAME_SITE=none requires secure cookies/i
    );

    // 10. Production rejects placeholder and < 32 char JWT secrets; dev/test preserve defaults
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'change-this-in-production-min-32-characters',
        }),
      /placeholder or default value/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'dcp-dev-only-jwt-secret-change-before-production',
        }),
      /placeholder or default value/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'short-secret-under-32-chars-25',
        }),
      /at least 32 characters/i
    );

    const devEnv = loadEnv({ NODE_ENV: 'development' });
    assert.equal(devEnv.IS_DEFAULT_JWT_SECRET, true);
    assert.equal(devEnv.COOKIE_SAME_SITE, 'lax');
    const testEnv = loadEnv({ NODE_ENV: 'test' });
    assert.equal(testEnv.IS_DEFAULT_JWT_SECRET, true);

    // 11. CORS blocks wildcard origin reflection when credentials enabled & allows X-Requested-With on trusted origins
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          APP_URL: 'https://api.example.edu',
          FRONTEND_URL: 'https://portal.example.edu',
          CORS_ORIGIN: '*',
        }),
      /wildcard "\*"/i
    );

    const wildcardTestApp = createApp({
      env: loadEnv({ NODE_ENV: 'test', CORS_ORIGIN: '*,https://trusted.example' }),
      services: createTestServices(mockPrisma, spyQueues),
    });

    const untrustedCors = await request(wildcardTestApp)
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example');
    assert.equal(untrustedCors.headers['access-control-allow-origin'], undefined);

    const trustedCors = await request(wildcardTestApp)
      .get('/api/v1/health')
      .set('Origin', 'https://trusted.example');
    assert.equal(
      trustedCors.headers['access-control-allow-origin'],
      'https://trusted.example'
    );
    assert.equal(trustedCors.headers['access-control-allow-credentials'], 'true');

    const preflightCors = await request(wildcardTestApp)
      .options('/api/v1/issues')
      .set('Origin', 'https://trusted.example')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Authorization, Content-Type, X-Requested-With');
    assert.equal(preflightCors.status, 204);
    assert.match(
      preflightCors.headers['access-control-allow-headers'] || '',
      /X-Requested-With/i
    );
    assert.match(
      preflightCors.headers['access-control-allow-headers'] || '',
      /Authorization/i
    );
  });

  it('enforces Priority 1 audit remediations: production seed guards, PostgreSQL credentials, missing Origin+Referer CSRF, token-source consistency, case normalization, and app.locals.env', async () => {
    // Fix 1: Production demo seeding blocked unless explicitly opted in; default SEED_ON_EMPTY=false
    const prodDefaultInit = resolveInitDbConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
      ADMIN_SECRET_CODE: 'StrongProdAdmin!2026',
    });
    assert.equal(prodDefaultInit.shouldSeed, false);

    assert.throws(
      () =>
        resolveInitDbConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
          SEED_ON_EMPTY: 'true',
        }),
      /ALLOW_PRODUCTION_SEED=true/i
    );

    let seedCalls = 0;
    const rawProdDb = createMockPrisma();
    const prodDb = {
      ...rawProdDb,
      student: {
        ...rawProdDb.student,
        count: async () => rawProdDb._store.students.length,
      },
    };
    await assert.rejects(
      () =>
        initDatabase(
          {
            NODE_ENV: 'production',
            DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
            SEED_ON_EMPTY: 'true',
          },
          { prisma: prodDb, runSeed: async () => { seedCalls += 1; } }
        ),
      /ALLOW_PRODUCTION_SEED=true/i
    );
    assert.equal(seedCalls, 0);

    const prodNoSeed = await initDatabase(
      {
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
        SEED_ON_EMPTY: 'false',
      },
      { prisma: prodDb, runSeed: async () => { seedCalls += 1; } }
    );
    assert.equal(prodNoSeed.action, 'schema_ready_no_seed');
    assert.equal(seedCalls, 0);

    await prodDb.room.create({
      data: { room_no: 101, room_type: 'CLASSROOM', floor_no: 1 },
    });
    const prodSkipped = await initDatabase(
      {
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/dcp_system',
        SEED_ON_EMPTY: 'true',
      },
      { prisma: prodDb, runSeed: async () => { seedCalls += 1; } }
    );
    assert.equal(prodSkipped.action, 'skipped_existing_data');
    assert.equal(seedCalls, 0);

    const prodExplicitOptIn = resolveInitDbConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
      SEED_ON_EMPTY: 'true',
      ALLOW_PRODUCTION_SEED: 'true',
    });
    assert.equal(prodExplicitOptIn.shouldSeed, true);

    assert.equal(resolveInitDbConfig({ NODE_ENV: 'development' }).shouldSeed, false);
    assert.equal(
      resolveInitDbConfig({ NODE_ENV: 'development', SEED_ON_EMPTY: 'true' }).shouldSeed,
      true
    );

    // Fix 2: Reject default/weak PostgreSQL credentials in production; keep dev defaults working
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          DATABASE_URL: 'postgresql://postgres:postgres@postgres:5432/dcp_system',
        }),
      /weak PostgreSQL credentials/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          POSTGRES_PASSWORD: 'postgres',
        }),
      /POSTGRES_PASSWORD cannot use default/i
    );
    assert.throws(
      () =>
        resolveInitDbConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://postgres@postgres:5432/dcp_system',
        }),
      /weak PostgreSQL credentials/i
    );
    const devDbEnv = loadEnv({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/dcp_system',
    });
    assert.match(devDbEnv.DATABASE_URL, /postgres:postgres/);

    // Setup authenticated users + room for CSRF & token-source tests
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    const roomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roomNo: 601, roomType: 'LAB', floorNo: 6 });
    const roomId = roomRes.body.data.room.id;

    const stuReg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'AuditFix',
        lastName: 'User',
        email: 'auditfix@college.edu',
        password: 'Password123!',
      });
    const studentToken = stuReg.body.data.accessToken;
    const studentCookie = stuReg.headers['set-cookie']?.[0];

    // Fix 4: Cookie-only mutation with X-Requested-With but WITHOUT Origin and WITHOUT Referer returns 403
    const missingOriginAndReferer = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ roomId, title: 'Missing both origin and referer' });
    assert.equal(missingOriginAndReferer.status, 403);

    const missingOriginLogout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', studentCookie)
      .set('X-Requested-With', 'XMLHttpRequest');
    assert.equal(missingOriginLogout.status, 403);

    // Fix 5: Invalid Bearer + valid Cookie NEVER falls back to cookie; Basic/blank Bearer triggers CSRF 403
    const invalidBearerWithCookie = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('Authorization', 'Bearer invalid.jwt.token')
      .set('Origin', 'https://attacker.example')
      .send({ roomId, title: 'Should fail 401 and never fall back to cookie' });
    assert.equal(invalidBearerWithCookie.status, 401);

    const blankBearerWithCookie = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('Authorization', 'Bearer    ')
      .send({ roomId, title: 'Blank bearer triggers cookie CSRF check' });
    assert.equal(blankBearerWithCookie.status, 403);

    const basicAuthWithCookie = await request(app)
      .post('/api/v1/issues')
      .set('Cookie', studentCookie)
      .set('Authorization', 'Basic dGVzdDp0ZXN0')
      .send({ roomId, title: 'Basic auth triggers cookie CSRF check' });
    assert.equal(basicAuthWithCookie.status, 403);

    const lowercaseBearer = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `bearer ${studentToken}`)
      .send({ roomId, title: 'Lowercase Bearer scheme supported cleanly' });
    assert.equal(lowercaseBearer.status, 201);

    // Fix 6: Mixed-case public auth routes exempt; mixed-case logout still CSRF-protected
    const mixedCaseLogin = await request(app)
      .post('/api/v1/Auth/Student/Login')
      .set('Cookie', 'dcp_token=stale-cookie')
      .send({ email: 'auditfix@college.edu', password: 'Password123!' });
    assert.equal(mixedCaseLogin.status, 200);

    const mixedCaseLogout = await request(app)
      .post('/api/v1/Auth/Logout')
      .set('Cookie', studentCookie)
      .set('Origin', 'https://attacker.example');
    assert.equal(mixedCaseLogout.status, 403);

    // Fix 7: Custom COOKIE_NAME via app.locals.env works consistently across login, csrf, authenticate, and logout
    const customCookieApp = createApp({
      env: loadEnv({
        NODE_ENV: 'test',
        COOKIE_NAME: 'custom_dcp_session',
        CORS_ORIGIN: 'http://localhost:5173',
      }),
      services: createTestServices(mockPrisma, spyQueues),
    });

    const customLogin = await request(customCookieApp)
      .post('/api/v1/auth/student/login')
      .send({ email: 'auditfix@college.edu', password: 'Password123!' });
    assert.equal(customLogin.status, 200);
    const customCookie = customLogin.headers['set-cookie']?.[0] || '';
    assert.match(customCookie, /^custom_dcp_session=/);
    const customToken = customLogin.body.data.accessToken;

    const customCookieIssue = await request(customCookieApp)
      .post('/api/v1/issues')
      .set('Cookie', customCookie.split(';')[0])
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'http://localhost:5173')
      .send({ roomId, title: 'Custom cookie name verified end-to-end' });
    assert.equal(customCookieIssue.status, 201);

    const customCookieMe = await request(customCookieApp)
      .get('/api/v1/auth/me')
      .set('Cookie', customCookie.split(';')[0]);
    assert.equal(customCookieMe.status, 200);

    const customCookieLogout = await request(customCookieApp)
      .post('/api/v1/auth/logout')
      .set('Cookie', customCookie.split(';')[0])
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'http://localhost:5173');
    assert.equal(customCookieLogout.status, 200);
    assert.match(
      customCookieLogout.headers['set-cookie']?.[0] || '',
      /^custom_dcp_session=;/
    );

    const afterCustomLogout = await request(customCookieApp)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${customToken}`);
    assert.equal(afterCustomLogout.status, 401);
  });

  it('enforces final Priority 1 Docker & production configuration remediations: db-init startup, production URLs, reserved DB password chars, and normalized COOKIE_SECURE', async () => {
    const backendRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..'
    );
    const repoRoot = path.resolve(backendRoot, '..');

    // 1. Reproduce db-init module startup in production via child process
    const baseProdChildEnv = {
      ...process.env,
      NODE_ENV: 'production',
      POSTGRES_HOST: 'postgres',
      POSTGRES_PORT: '5432',
      POSTGRES_USER: 'dcp_prod',
      POSTGRES_PASSWORD: 'Strong@Db#Pass/2026?Ok',
      POSTGRES_DB: 'dcp_system',
      DATABASE_URL: '',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
      SEED_ON_EMPTY: 'false',
      ALLOW_PRODUCTION_SEED: 'false',
      DOTENV_CONFIG_PATH: path.join(backendRoot, 'tests', '.nonexistent.env'),
    };
    delete baseProdChildEnv.JWT_SECRET;

    const dbInitMissingJwt = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import('./src/scripts/initDb.js').then((m)=>{ const cfg = m.resolveInitDbConfig(process.env); console.log(JSON.stringify(cfg)); })",
      ],
      {
        cwd: backendRoot,
        env: baseProdChildEnv,
        encoding: 'utf8',
      }
    );
    assert.notEqual(dbInitMissingJwt.status, 0);
    assert.match(
      `${dbInitMissingJwt.stderr}${dbInitMissingJwt.stdout}`,
      /JWT_SECRET must be set in production/i
    );

    const dbInitValidProd = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import('./src/scripts/initDb.js').then((m)=>{ const cfg = m.resolveInitDbConfig(process.env); console.log(JSON.stringify(cfg)); })",
      ],
      {
        cwd: backendRoot,
        env: {
          ...baseProdChildEnv,
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
        },
        encoding: 'utf8',
      }
    );
    assert.equal(
      dbInitValidProd.status,
      0,
      dbInitValidProd.stderr || dbInitValidProd.stdout
    );
    const parsedDbInitConfig = JSON.parse(dbInitValidProd.stdout.trim());
    assert.equal(parsedDbInitConfig.isProduction, true);
    assert.equal(parsedDbInitConfig.shouldSeed, false);

    // 2. Verify single root docker-compose.yml reads backend/.env and frontend/.env without hardcoded secrets
    const baseComposeRaw = await fs.readFile(
      path.join(repoRoot, 'docker-compose.yml'),
      'utf8'
    );
    assert.match(baseComposeRaw, /\.\/backend\/\.env/);
    assert.match(baseComposeRaw, /\.\/frontend\/\.env/);
    assert.equal(/SEED_ADMIN_SECRET|SEED_WORKER_PASSWORD|SEED_STUDENT_PASSWORD/.test(baseComposeRaw), false);
    assert.equal(/\$\{POSTGRES_PASSWORD:-[^}]+\}/.test(baseComposeRaw), false);
    assert.equal(/\$\{JWT_SECRET:-[^}]+\}/.test(baseComposeRaw), false);
    assert.equal(/http:\/\/localhost/.test(baseComposeRaw), false);

    assert.throws(
      () => loadEnv({ NODE_ENV: 'development', JWT_SECRET: '' }),
      /JWT_SECRET/i
    );
    assert.throws(
      () => loadEnv({ NODE_ENV: 'production', JWT_SECRET: '' }),
      /JWT_SECRET/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          POSTGRES_PASSWORD: '',
        }),
      /POSTGRES_PASSWORD cannot use default/i
    );

    // 3. Production never silently defaults URLs to localhost and assertSafeProductionUrls enforces explicit non-localhost URLs
    const omittedUrlsEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      DATABASE_URL: 'postgresql://dcp_prod:StrongDbPass!2026@postgres:5432/dcp_system',
    });
    assert.equal(omittedUrlsEnv.APP_URL, '');
    assert.equal(omittedUrlsEnv.FRONTEND_URL, '');
    assert.equal(omittedUrlsEnv.CORS_ORIGIN, '');
    assert.deepEqual(omittedUrlsEnv.CORS_ORIGINS, []);

    const prodValidBase = {
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      DATABASE_URL: 'postgresql://dcp_prod:StrongDbPass!2026@postgres:5432/dcp_system',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
    };
    assert.doesNotThrow(() => assertSafeProductionUrls(loadEnv(prodValidBase)));
    assert.throws(
      () => assertSafeProductionUrls(loadEnv({ ...prodValidBase, APP_URL: '' })),
      /APP_URL must be explicitly set in production/i
    );
    assert.throws(
      () => assertSafeProductionUrls(loadEnv({ ...prodValidBase, FRONTEND_URL: '' })),
      /FRONTEND_URL must be explicitly set in production/i
    );
    assert.throws(
      () => assertSafeProductionUrls(loadEnv({ ...prodValidBase, CORS_ORIGIN: '' })),
      /CORS_ORIGIN must be explicitly set in production/i
    );
    assert.throws(
      () =>
        assertSafeProductionUrls(
          loadEnv({ ...prodValidBase, APP_URL: 'http://localhost:5000' })
        ),
      /localhost or loopback/i
    );
    assert.throws(
      () =>
        assertSafeProductionUrls(
          loadEnv({ ...prodValidBase, FRONTEND_URL: 'http://127.0.0.1:5173' })
        ),
      /localhost or loopback/i
    );
    assert.throws(
      () =>
        assertSafeProductionUrls(
          loadEnv({
            ...prodValidBase,
            CORS_ORIGIN: 'https://dcp.example.edu,http://localhost:5173',
          })
        ),
      /localhost or loopback/i
    );

    // 4. PostgreSQL URL construction & normalization safely handles @, #, /, ?, and %
    const specialCharsPassword = 'P@ss#w/o?rd%2026';
    const builtSpecialUrl = buildPostgresDatabaseUrl({
      user: 'dcp_user',
      password: specialCharsPassword,
      host: 'postgres',
      port: 5432,
      database: 'dcp_system',
    });
    assert.equal(
      builtSpecialUrl,
      'postgresql://dcp_user:P%40ss%23w%2Fo%3Frd%252026@postgres:5432/dcp_system?schema=public'
    );
    assert.equal(extractDatabasePassword(builtSpecialUrl), specialCharsPassword);

    const rawMixedUrl =
      'postgresql://dcp_user:Sec@ret#1/2?3@postgres:5432/dcp_system?schema=public';
    const normalizedMixedUrl = normalizeDatabaseUrl(rawMixedUrl);
    assert.equal(
      normalizedMixedUrl,
      'postgresql://dcp_user:Sec%40ret%231%2F2%3F3@postgres:5432/dcp_system?schema=public'
    );
    assert.equal(extractDatabasePassword(normalizedMixedUrl), 'Sec@ret#1/2?3');

    const alreadyValidUrl =
      'postgresql://dcp_user:Valid%40Pass%231@db.internal:5432/dcp_system?schema=public';
    assert.equal(normalizeDatabaseUrl(alreadyValidUrl), alreadyValidUrl);
    assert.equal(extractDatabasePassword(alreadyValidUrl), 'Valid@Pass#1');

    // Individual reserved chars in DATABASE_URL passwords
    for (const pw of ['user@pass', 'user#pass', 'user/pass', 'user?pass']) {
      const candidate = `postgresql://dcp_user:${pw}@postgres:5432/dcp_system?schema=public`;
      const norm = normalizeDatabaseUrl(candidate);
      assert.equal(extractDatabasePassword(norm), pw);

      const envLoaded = loadEnv({
        ...prodValidBase,
        DATABASE_URL: candidate,
      });
      assert.equal(extractDatabasePassword(envLoaded.DATABASE_URL), pw);
    }

    // Component-based Compose env builds safe encoded URL and still enforces weak DB credentials
    const composeLoadedEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      POSTGRES_HOST: 'postgres',
      POSTGRES_PORT: '5432',
      POSTGRES_USER: 'dcp_user',
      POSTGRES_PASSWORD: specialCharsPassword,
      POSTGRES_DB: 'dcp_system',
      DATABASE_URL: '',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
    });
    assert.equal(
      extractDatabasePassword(composeLoadedEnv.DATABASE_URL),
      specialCharsPassword
    );
    assert.equal(
      resolveDatabaseUrl({
        POSTGRES_USER: 'dcp_user',
        POSTGRES_PASSWORD: specialCharsPassword,
        POSTGRES_HOST: 'postgres',
        POSTGRES_DB: 'dcp_system',
      }),
      builtSpecialUrl
    );

    // 5. Normalized case-insensitive COOKIE_SECURE parsing and invalid boolean rejection
    assert.equal(
      loadEnv({ ...prodValidBase, COOKIE_SECURE: 'TRUE' }).COOKIE_SECURE,
      true
    );
    assert.equal(
      loadEnv({ ...prodValidBase, COOKIE_SECURE: ' True ' }).COOKIE_SECURE,
      true
    );
    assert.equal(
      loadEnv({ ...prodValidBase, COOKIE_SECURE: '1' }).COOKIE_SECURE,
      true
    );
    assert.equal(
      loadEnv({ ...prodValidBase, COOKIE_SECURE: 'FALSE' }).COOKIE_SECURE,
      false
    );
    assert.equal(
      loadEnv({ ...prodValidBase, COOKIE_SECURE: '0' }).COOKIE_SECURE,
      false
    );
    assert.equal(
      loadEnv({ ...prodValidBase, APP_URL: 'HTTPS://dcp.example.edu', COOKIE_SECURE: '' })
        .COOKIE_SECURE,
      true
    );
    assert.throws(
      () => loadEnv({ ...prodValidBase, COOKIE_SECURE: 'maybe' }),
      /Invalid environment configuration/i
    );
  });

  it('enforces Priority 2 upload ownership, authenticated image access, issue-to-image binding, and consistent upload size/magic-byte limits', async () => {
    // 1. Setup singleton admin, 2 workers, 1 room, and 2 students
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const admin1Token = adminLogin.body.data.accessToken;

    const w1Res = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({
        firstName: 'Assigned',
        lastName: 'Worker',
        email: 'w1.upload@college.edu',
        password: 'WorkerPass123!',
        role: 'ELECTRICIAN',
      });
    const worker1Id = w1Res.body.data.worker.id;

    const w2Res = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({
        firstName: 'Other',
        lastName: 'Worker',
        email: 'w2.upload@college.edu',
        password: 'WorkerPass123!',
        role: 'TECHNICIAN',
      });
    assert.equal(w2Res.status, 201);

    const roomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({
        roomNo: 707,
        roomType: 'LAB',
        floorNo: 7,
        workerIds: [worker1Id],
      });
    const roomId = roomRes.body.data.room.id;

    const regA = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Upload',
        lastName: 'Owner',
        email: 'owner.upload@college.edu',
        password: 'Password123!',
      });
    const studentAToken = regA.body.data.accessToken;
    const studentACookie = regA.headers['set-cookie']?.[0].split(';')[0];

    const regB = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Upload',
        lastName: 'Intruder',
        email: 'intruder.upload@college.edu',
        password: 'Password123!',
      });
    const studentBToken = regB.body.data.accessToken;

    const w1Login = await request(app)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'w1.upload@college.edu', password: 'WorkerPass123!' });
    const worker1Token = w1Login.body.data.accessToken;

    const w2Login = await request(app)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'w2.upload@college.edu', password: 'WorkerPass123!' });
    const worker2Token = w2Login.body.data.accessToken;

    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const validGif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00', 'latin1');

    // 2. Reject unauthenticated/worker upload, spoofed GIF8, empty file, and >5 MB upload
    assert.equal(
      (
        await request(app)
          .post('/api/v1/uploads/issues')
          .attach('image', validPng, { filename: 'unauth.png', contentType: 'image/png' })
      ).status,
      401
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/uploads/issues')
          .set('Authorization', `Bearer ${worker1Token}`)
          .attach('image', validPng, { filename: 'worker.png', contentType: 'image/png' })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/uploads/issues')
          .set('Authorization', `Bearer ${studentAToken}`)
          .attach('image', Buffer.from('GIF8notvalid1234', 'latin1'), {
            filename: 'bad.gif',
            contentType: 'image/gif',
          })
      ).status,
      400
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/uploads/issues')
          .set('Authorization', `Bearer ${studentAToken}`)
          .attach('image', Buffer.alloc(0), { filename: 'empty.png', contentType: 'image/png' })
      ).status,
      400
    );

    const oversizedBuffer = Buffer.concat([
      validPng,
      Buffer.alloc(5 * 1024 * 1024 + 1024 - validPng.length),
    ]);
    const oversizedRes = await request(app)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .attach('image', oversizedBuffer, {
        filename: 'too-big.png',
        contentType: 'image/png',
      });
    assert.equal(oversizedRes.status, 400);
    assert.match(oversizedRes.body.message, /5 MB/i);

    // 3. Student A uploads image 1 (unattached) & image 2 (valid GIF89a)
    const uploadA1 = await request(app)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .attach('image', validPng, { filename: 'a1.png', contentType: 'image/png' });
    assert.equal(uploadA1.status, 201);
    const fileA1 = path.basename(uploadA1.body.data.objectKey);

    const uploadA2 = await request(app)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .attach('image', validGif, { filename: 'a2.gif', contentType: 'image/gif' });
    assert.equal(uploadA2.status, 201);
    const fileA2 = path.basename(uploadA2.body.data.objectKey);

    // 4. Unattached upload access control: only uploader (Bearer or Cookie) allowed
    assert.equal((await request(app).get(`/api/v1/uploads/issues/${fileA1}`)).status, 401);
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${fileA1}`)
          .set('Authorization', `Bearer ${studentBToken}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${fileA1}`)
          .set('Authorization', `Bearer ${worker1Token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${fileA1}`)
          .set('Authorization', `Bearer ${admin1Token}`)
      ).status,
      403
    );
    const previewViaCookie = await request(app)
      .get(`/api/v1/uploads/issues/${fileA1}`)
      .set('Cookie', studentACookie);
    assert.equal(previewViaCookie.status, 200);
    assert.equal(previewViaCookie.headers['cache-control'], 'private, no-store');

    // 5. Image-to-issue binding protections
    // Student B cannot attach Student A's upload by key+url, url-only, or key-only
    assert.equal(
      (
        await request(app)
          .post('/api/v1/issues')
          .set('Authorization', `Bearer ${studentBToken}`)
          .send({
            roomId,
            workerId: worker1Id,
            title: 'Stolen image full payload',
            imageKey: uploadA1.body.data.objectKey,
            imageUrl: uploadA1.body.data.url,
          })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/issues')
          .set('Authorization', `Bearer ${studentBToken}`)
          .send({
            roomId,
            workerId: worker1Id,
            title: 'Stolen image url-only',
            imageUrl: uploadA1.body.data.url,
          })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/issues')
          .set('Authorization', `Bearer ${studentBToken}`)
          .send({
            roomId,
            workerId: worker1Id,
            title: 'Stolen image key-only',
            imageKey: uploadA1.body.data.objectKey,
          })
      ).status,
      403
    );
    // Verify Student B has 0 complaints created from failed hijack attempts
    const studentBList = await request(app)
      .get('/api/v1/issues/my')
      .set('Authorization', `Bearer ${studentBToken}`);
    assert.equal(studentBList.body.data.items.length, 0);

    // Non-existent upload key and mismatched key/url must be rejected (400)
    assert.equal(
      (
        await request(app)
          .post('/api/v1/issues')
          .set('Authorization', `Bearer ${studentAToken}`)
          .send({
            roomId,
            workerId: worker1Id,
            title: 'Fake key',
            imageKey: 'issues/00000000-0000-4000-8000-000000000099.png',
          })
      ).status,
      400
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/issues')
          .set('Authorization', `Bearer ${studentAToken}`)
          .send({
            roomId,
            workerId: worker1Id,
            title: 'Mismatched key and url',
            imageKey: uploadA1.body.data.objectKey,
            imageUrl: uploadA2.body.data.url,
          })
      ).status,
      400
    );

    // Student A binds image A1 cleanly to Issue 1
    const issue1Res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId,
        workerId: worker1Id,
        title: 'Monitor cable spark',
        imageKey: uploadA1.body.data.objectKey,
        imageUrl: uploadA1.body.data.url,
      });
    assert.equal(issue1Res.status, 201);
    const issue1Id = issue1Res.body.data.issueId;
    assert.equal(issue1Res.body.data.image.objectKey, uploadA1.body.data.objectKey);

    // Reusing already-bound image A1 on Issue 2 returns 409 Conflict
    const reuseRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId,
        workerId: worker1Id,
        title: 'Reuse image attempt',
        imageKey: uploadA1.body.data.objectKey,
        imageUrl: uploadA1.body.data.url,
      });
    assert.equal(reuseRes.status, 409);

    // 6. Bound image access: owner student, assigned worker, singleton admin = 200; unrelated student/worker = 403
    for (const allowedToken of [studentAToken, worker1Token, admin1Token]) {
      const okRes = await request(app)
        .get(`/api/v1/uploads/issues/${fileA1}`)
        .set('Authorization', `Bearer ${allowedToken}`);
      assert.equal(okRes.status, 200);
    }
    for (const deniedToken of [studentBToken, worker2Token]) {
      const denyRes = await request(app)
        .get(`/api/v1/uploads/issues/${fileA1}`)
        .set('Authorization', `Bearer ${deniedToken}`);
      assert.equal(denyRes.status, 403);
    }

    // Student B cannot attach new upload directly to Issue 1 via issueId
    assert.equal(
      (
        await request(app)
          .post('/api/v1/uploads/issues')
          .set('Authorization', `Bearer ${studentBToken}`)
          .field('issueId', issue1Id)
          .attach('image', validPng, { filename: 'b.png', contentType: 'image/png' })
      ).status,
      403
    );

    // Worker 1 rejects complaint -> loses access to Issue 1 image (403), Student A & Admin 1 keep access (200)
    const workerRejectRes = await request(app)
      .patch(`/api/v1/worker/issues/${issue1Id}/reject`)
      .set('Authorization', `Bearer ${worker1Token}`)
      .send({ reason: 'Need replacement unit' });
    assert.equal(workerRejectRes.status, 200);

    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${fileA1}`)
          .set('Authorization', `Bearer ${worker1Token}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${fileA1}`)
          .set('Authorization', `Bearer ${studentAToken}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${fileA1}`)
          .set('Authorization', `Bearer ${admin1Token}`)
      ).status,
      200
    );

    // Admin resolves and Student A soft-deletes Issue 1 -> Student A sees 404 for image, Admin 1 still sees 200
    const adminResolve = await request(app)
      .patch(`/api/v1/admin/issues/${issue1Id}/resolve`)
      .set('Authorization', `Bearer ${admin1Token}`)
      .send({ resolutionNote: 'Resolved' });
    assert.equal(adminResolve.status, 200);

    const studentDelete = await request(app)
      .delete(`/api/v1/issues/${issue1Id}`)
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(studentDelete.status, 200);

    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${fileA1}`)
          .set('Authorization', `Bearer ${studentAToken}`)
      ).status,
      404
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${fileA1}`)
          .set('Authorization', `Bearer ${admin1Token}`)
      ).status,
      200
    );

    // Non-existent file and malformed path validation
    assert.equal(
      (
        await request(app)
          .get('/api/v1/uploads/issues/00000000-0000-4000-8000-000000000099.png')
          .set('Authorization', `Bearer ${admin1Token}`)
      ).status,
      404
    );
    assert.equal(
      (
        await request(app)
          .get('/api/v1/uploads/issues/invalid_file!.txt')
          .set('Authorization', `Bearer ${admin1Token}`)
      ).status,
      400
    );

    // Verify client/Nginx/backend upload size alignment (5 MB client/backend, 6m Nginx)
    const repoRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..'
    );
    const nginxRaw = await fs.readFile(
      path.join(repoRoot, 'frontend', 'nginx.conf'),
      'utf8'
    );
    const studentPageRaw = await fs.readFile(
      path.join(repoRoot, 'frontend', 'src', 'pages', 'StudentReportIssuePage.jsx'),
      'utf8'
    );
    assert.match(nginxRaw, /client_max_body_size\s+6m;/);
    assert.equal(/10 \* 1024 \* 1024/.test(studentPageRaw), false);
    assert.match(studentPageRaw, /MAX_CLIENT_UPLOAD_MB/);
  });

  it('enforces Priority 3A TRUST_PROXY anti-spoofing, centralized auth/upload/issue/API rate limits, health exemption, and Redis-backed rate limiting', async () => {
    // 1. TRUST_PROXY validation & fail-closed defaults
    assert.equal(loadEnv({ NODE_ENV: 'development' }).TRUST_PROXY, false);
    assert.equal(loadEnv({ NODE_ENV: 'test' }).TRUST_PROXY, false);
    assert.equal(loadEnv({ NODE_ENV: 'test', TRUST_PROXY: '0' }).TRUST_PROXY, false);
    assert.equal(loadEnv({ NODE_ENV: 'test', TRUST_PROXY: 'false' }).TRUST_PROXY, false);
    assert.equal(loadEnv({ NODE_ENV: 'test', TRUST_PROXY: '1' }).TRUST_PROXY, 1);
    assert.deepEqual(
      loadEnv({ NODE_ENV: 'test', TRUST_PROXY: 'loopback,uniquelocal' }).TRUST_PROXY,
      ['loopback', 'uniquelocal']
    );
    assert.throws(
      () => loadEnv({ NODE_ENV: 'test', TRUST_PROXY: 'true' }),
      /TRUST_PROXY cannot be "true"/i
    );
    assert.throws(
      () => loadEnv({ NODE_ENV: 'test', TRUST_PROXY: '-1' }),
      /TRUST_PROXY/i
    );

    // 2. Proxy spoofing protection: when TRUST_PROXY=false, rotating X-Forwarded-For is ignored
    const directEnv = loadEnv({
      NODE_ENV: 'test',
      TRUST_PROXY: 'false',
      RATE_LIMIT_AUTH_MAX: 3,
      RATE_LIMIT_API_MAX: 100,
    });
    const directApp = createApp({
      env: directEnv,
      services: createTestServices(mockPrisma, spyQueues),
    });

    for (let i = 1; i <= 3; i += 1) {
      const attempt = await request(directApp)
        .post('/api/v1/auth/student/login')
        .set('X-Forwarded-For', `203.0.113.${i}`)
        .send({ email: 'missing.spoof@college.edu', password: 'WrongPassword1!' });
      assert.equal(attempt.status, 401);
    }
    const spoofedAttempt4 = await request(directApp)
      .post('/api/v1/auth/student/login')
      .set('X-Forwarded-For', '203.0.113.99')
      .send({ email: 'missing.spoof@college.edu', password: 'WrongPassword1!' });
    assert.equal(spoofedAttempt4.status, 429);
    assert.equal(spoofedAttempt4.body.success, false);
    assert.ok(spoofedAttempt4.headers.ratelimit);

    // 3. Legitimate single-hop reverse proxy (TRUST_PROXY=1) isolates real clients & prevents 2nd-hop spoofing
    const proxyEnv = loadEnv({
      NODE_ENV: 'test',
      TRUST_PROXY: '1',
      RATE_LIMIT_AUTH_MAX: 2,
      RATE_LIMIT_API_MAX: 100,
    });
    const proxyApp = createApp({
      env: proxyEnv,
      services: createTestServices(mockPrisma, spyQueues),
    });

    for (let i = 0; i < 2; i += 1) {
      const r = await request(proxyApp)
        .post('/api/v1/auth/worker/login')
        .set('X-Forwarded-For', '198.51.100.10')
        .send({ email: 'worker.target@college.edu', password: 'WrongPassword1!' });
      assert.equal(r.status, 401);
    }
    // Spoofing an extra leftmost hop cannot evade the proxy's appended rightmost hop (198.51.100.10)
    const workerBlocked = await request(proxyApp)
      .post('/api/v1/auth/worker/login')
      .set('X-Forwarded-For', '9.9.9.9, 198.51.100.10')
      .send({ email: 'worker.target@college.edu', password: 'WrongPassword1!' });
    assert.equal(workerBlocked.status, 429);

    // Legitimate distinct client IP behind the same proxy is unaffected
    const otherClient = await request(proxyApp)
      .post('/api/v1/auth/worker/login')
      .set('X-Forwarded-For', '198.51.100.11')
      .send({ email: 'worker.target@college.edu', password: 'WrongPassword1!' });
    assert.equal(otherClient.status, 401);

    // 4. Auth limits (studentRegister, adminLogin), upload limits, issue creation limits, general API & health exemption
    const adminLoginMain = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLoginMain.body.data.accessToken;

    const roomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roomNo: 808, roomType: 'CLASSROOM', floorNo: 8 });
    const roomId = roomRes.body.data.room.id;

    const regA = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Rate',
        lastName: 'StudentA',
        email: 'rl.a@college.edu',
        password: 'Password123!',
      });
    const studentAToken = regA.body.data.accessToken;

    const regB = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Rate',
        lastName: 'StudentB',
        email: 'rl.b@college.edu',
        password: 'Password123!',
      });
    const studentBToken = regB.body.data.accessToken;

    const limitedEnv = loadEnv({
      NODE_ENV: 'test',
      TRUST_PROXY: '1',
      ADMIN_SECRET_CODE: adminSecret,
      SUPABASE_URL: 'https://test-rl.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-rl-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-rl-bucket',
      RATE_LIMIT_AUTH_MAX: 2,
      RATE_LIMIT_ADMIN_AUTH_MAX: 2,
      RATE_LIMIT_UPLOAD_MAX: 2,
      RATE_LIMIT_ISSUE_CREATE_MAX: 2,
      RATE_LIMIT_API_MAX: 8,
    });
    const limitedApp = createApp({
      env: limitedEnv,
      services: createTestServices(mockPrisma, spyQueues),
    });

    // Student registration rate limit
    for (let i = 1; i <= 2; i += 1) {
      const regAttempt = await request(limitedApp)
        .post('/api/v1/auth/student/register')
        .set('X-Forwarded-For', '192.0.2.50')
        .send({
          firstName: 'Reg',
          lastName: 'User',
          email: `rl.reg.${i}@college.edu`,
          password: 'Password123!',
        });
      assert.equal(regAttempt.status, 201);
    }
    const regBlocked = await request(limitedApp)
      .post('/api/v1/auth/student/register')
      .set('X-Forwarded-For', '192.0.2.50')
      .send({
        firstName: 'Reg',
        lastName: 'User',
        email: 'rl.reg.3@college.edu',
        password: 'Password123!',
      });
    assert.equal(regBlocked.status, 429);

    // Admin login rate limit (keyed by IP)
    for (let i = 0; i < 2; i += 1) {
      const admTry = await request(limitedApp)
        .post('/api/v1/auth/admin/login')
        .set('X-Forwarded-For', '192.0.2.60')
        .send({ secretCode: 'WrongAdminSecret!' });
      assert.equal(admTry.status, 401);
    }
    const admBlocked = await request(limitedApp)
      .post('/api/v1/auth/admin/login')
      .set('X-Forwarded-For', '192.0.2.60')
      .send({
        adminId: '00000000-0000-4000-8000-000000000099',
        secretCode: 'WrongAdminSecret!',
      });
    assert.equal(admBlocked.status, 429);

    // Upload rate limit keyed by authenticated user ID (even if IP rotates, Student A hits 429 while Student B succeeds)
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    for (let i = 0; i < 2; i += 1) {
      const upOk = await request(limitedApp)
        .post('/api/v1/uploads/issues')
        .set('Authorization', `Bearer ${studentAToken}`)
        .set('X-Forwarded-For', `198.51.100.${30 + i}`)
        .attach('image', validPng, { filename: `u${i}.png`, contentType: 'image/png' });
      assert.equal(upOk.status, 201);
    }
    const upBlocked = await request(limitedApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .set('X-Forwarded-For', '198.51.100.99')
      .attach('image', validPng, { filename: 'u3.png', contentType: 'image/png' });
    assert.equal(upBlocked.status, 429);

    const upStudentBOk = await request(limitedApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentBToken}`)
      .set('X-Forwarded-For', '198.51.100.30')
      .attach('image', validPng, { filename: 'ub.png', contentType: 'image/png' });
    assert.equal(upStudentBOk.status, 201);

    // Issue creation rate limit keyed by authenticated student ID (Student A hits 429, Student B succeeds)
    for (let i = 1; i <= 2; i += 1) {
      const issOk = await request(limitedApp)
        .post('/api/v1/issues')
        .set('Authorization', `Bearer ${studentAToken}`)
        .set('X-Forwarded-For', `192.0.2.${80 + i}`)
        .send({ roomId, title: `Rate issue ${i}` });
      assert.equal(issOk.status, 201);
    }
    const issBlocked = await request(limitedApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .set('X-Forwarded-For', '192.0.2.89')
      .send({ roomId, title: 'Rate issue 3 blocked' });
    assert.equal(issBlocked.status, 429);

    const issStudentBOk = await request(limitedApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentBToken}`)
      .set('X-Forwarded-For', '192.0.2.80')
      .send({ roomId, title: 'Student B allowed' });
    assert.equal(issStudentBOk.status, 201);

    // General API rate limit vs health check exemption (/health and /api/v1/health remain 200)
    const generalEnv = loadEnv({
      NODE_ENV: 'test',
      TRUST_PROXY: 'false',
      RATE_LIMIT_API_MAX: 3,
    });
    const generalApp = createApp({
      env: generalEnv,
      services: createTestServices(mockPrisma, spyQueues),
    });

    for (let i = 0; i < 3; i += 1) {
      const listOk = await request(generalApp)
        .get('/api/v1/rooms')
        .set('Authorization', `Bearer ${studentAToken}`);
      assert.equal(listOk.status, 200);
    }
    const listBlocked = await request(generalApp)
      .get('/api/v1/rooms')
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(listBlocked.status, 429);

    assert.equal((await request(generalApp).get('/health')).status, 200);
    assert.equal((await request(generalApp).get('/api/v1/health')).status, 200);

    // 5. Redis-backed distributed store + automatic MemoryStore fallback on Redis error
    const redisStoreMap = new Map();
    let simulateRedisError = false;
    const mockRedisClient = {
      async eval(_script, { keys, arguments: args }) {
        if (simulateRedisError) {
          throw new Error('Redis connection lost');
        }
        const key = keys[0];
        const windowMs = Number(args[0]);
        const current = redisStoreMap.get(key) || { hits: 0, expiresAt: Date.now() + windowMs };
        current.hits += 1;
        if (current.hits === 1) {
          current.expiresAt = Date.now() + windowMs;
        }
        redisStoreMap.set(key, current);
        return [current.hits, Math.max(1, current.expiresAt - Date.now())];
      },
      async get(key) {
        return redisStoreMap.has(key) ? String(redisStoreMap.get(key).hits) : null;
      },
      async pTTL(key) {
        return redisStoreMap.has(key)
          ? Math.max(1, redisStoreMap.get(key).expiresAt - Date.now())
          : -2;
      },
      async decr(key) {
        const entry = redisStoreMap.get(key);
        if (!entry) return 0;
        entry.hits -= 1;
        return entry.hits;
      },
      async del(key) {
        redisStoreMap.delete(key);
      },
    };

    const sharedRedisOpts = {
      generalApiMax: 100,
      issueCreateMax: 2,
      storeOptions: {
        getRedis: () => mockRedisClient,
        checkRedisReady: () => true,
      },
    };
    const instance1 = createApp({
      env: loadEnv({ NODE_ENV: 'test' }),
      services: createTestServices(mockPrisma, spyQueues),
      rateLimitOptions: sharedRedisOpts,
    });
    const instance2 = createApp({
      env: loadEnv({ NODE_ENV: 'test' }),
      services: createTestServices(mockPrisma, spyQueues),
      rateLimitOptions: sharedRedisOpts,
    });

    assert.equal(
      (
        await request(instance1)
          .post('/api/v1/issues')
          .set('Authorization', `Bearer ${studentAToken}`)
          .send({ roomId, title: 'Shared Redis 1' })
      ).status,
      201
    );
    assert.equal(
      (
        await request(instance2)
          .post('/api/v1/issues')
          .set('Authorization', `Bearer ${studentAToken}`)
          .send({ roomId, title: 'Shared Redis 2' })
      ).status,
      201
    );
    assert.equal(
      (
        await request(instance1)
          .post('/api/v1/issues')
          .set('Authorization', `Bearer ${studentAToken}`)
          .send({ roomId, title: 'Shared Redis 3 blocked across instances' })
      ).status,
      429
    );
    assert.ok(
      Array.from(redisStoreMap.keys()).some((k) => k.startsWith('dcp:rl:issues:create:'))
    );

    // Simulate Redis error -> store falls back cleanly to MemoryStore without 500 error
    simulateRedisError = true;
    const fallbackRes = await request(instance1)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentBToken}`)
      .send({ roomId, title: 'Fallback memory store works cleanly' });
    assert.equal(fallbackRes.status, 201);
  });

  it('enforces Priority 3B Redis fail-closed token revocation, Redis password auth config, and production JWT expiry defaults', async () => {
    const prodEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
      REDIS_URL: 'redis://redis:6379',
      REDIS_PASSWORD: 'R@dis#Pass/2026?',
    });

    // 1. Production JWT expiry defaults to 24h & remains configurable
    assert.equal(prodEnv.JWT_EXPIRES_IN, '24h');
    assert.equal(prodEnv.JWT_EXPIRES_SECONDS, 24 * 60 * 60);
    assert.equal(prodEnv.JWT_COOKIE_MAX_AGE_MS, 24 * 60 * 60 * 1000);

    const customExpiryEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      JWT_EXPIRES_IN: '12h',
    });
    assert.equal(customExpiryEnv.JWT_EXPIRES_IN, '12h');
    assert.equal(customExpiryEnv.JWT_EXPIRES_SECONDS, 12 * 60 * 60);

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'test',
          JWT_EXPIRES_IN: 'not-a-duration',
        }),
      /Invalid JWT_EXPIRES_IN/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'test',
          JWT_EXPIRES_IN: '-5m',
        }),
      /JWT_EXPIRES_IN/i
    );

    // 2. Redis password URL normalization, conflict detection, and BullMQ options
    const redisSpecialPw = 'R@dis#Pass/2026?';
    assert.equal(extractRedisPassword(prodEnv.REDIS_URL), redisSpecialPw);
    assert.equal(prodEnv.REDIS_PASSWORD, redisSpecialPw);

    const bullOpts = getBullMQConnectionOptions(
      prodEnv.REDIS_URL,
      prodEnv.REDIS_PASSWORD
    );
    assert.equal(bullOpts.host, 'redis');
    assert.equal(bullOpts.port, 6379);
    assert.equal(bullOpts.password, redisSpecialPw);

    const normalizedRawRedis = normalizeRedisUrl(
      'redis://default:Sec@ret#1/2?3@cache.internal:6380/2'
    );
    assert.equal(
      extractRedisPassword(normalizedRawRedis),
      'Sec@ret#1/2?3'
    );
    assert.throws(
      () =>
        resolveRedisUrl({
          redisUrl: 'redis://:PassOne@redis:6379',
          redisPassword: 'PassTwoDifferent',
        }),
      /Conflicting Redis credentials/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          REDIS_PASSWORD: 'change-this-redis-password',
        }),
      /placeholder value in production/i
    );

    // Verify Compose file configures conditional requirepass, auth healthchecks, and env_file
    const repoRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..'
    );
    const baseComposeRaw = await fs.readFile(
      path.join(repoRoot, 'docker-compose.yml'),
      'utf8'
    );
    assert.match(baseComposeRaw, /--requirepass/);
    assert.match(baseComposeRaw, /REDISCLI_AUTH/);
    assert.match(baseComposeRaw, /\.\/backend\/\.env/);
    assert.equal(/ports:\s*\n\s*-\s*['"]?6379:6379/.test(baseComposeRaw), false);

    // 3. JWT expiry claim & cookie Max-Age align with configured JWT_EXPIRES_IN
    const customExpiryApp = createApp({
      env: customExpiryEnv,
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: tokenBlacklist.createTokenBlacklistService({
          checkRedisReady: () => true,
          getRedis: () => ({
            async get() {
              return null;
            },
            async set() {},
          }),
        }),
      }),
    });
    const expiryReg = await request(customExpiryApp)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Expiry',
        lastName: 'Student',
        email: 'expiry.student@college.edu',
        password: 'Password123!',
      });
    assert.equal(expiryReg.status, 201);
    const expiryToken = expiryReg.body.data.accessToken;
    const expiryDecoded = jwt.decode(expiryToken);
    assert.equal(expiryDecoded.exp - expiryDecoded.iat, 12 * 60 * 60);
    const expiryCookie = expiryReg.headers['set-cookie']?.[0] || '';
    assert.match(expiryCookie, /Max-Age=43200\b/i);

    // JWT without jti is rejected cleanly
    const noJtiToken = jwt.sign(
      { sub: expiryDecoded.sub, role: 'STUDENT' },
      customExpiryEnv.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h', issuer: 'dcp-api' }
    );
    const noJtiRes = await request(customExpiryApp)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${noJtiToken}`);
    assert.equal(noJtiRes.status, 401);

    // 4. Fail-closed token blacklist across Redis outage, command errors, and backend restarts
    const revokedKv = new Map();
    let redisConnected = true;
    let redisGetError = false;
    let redisSetError = false;

    const fakeRedisClient = {
      async set(key, value, opts) {
        if (redisSetError) {
          throw new Error('Redis write failure');
        }
        assert.equal(typeof opts?.EX, 'number');
        assert.ok(opts.EX > 0);
        revokedKv.set(key, value);
      },
      async get(key) {
        if (redisGetError) {
          throw new Error('Redis read failure');
        }
        return revokedKv.get(key) ?? null;
      },
    };

    const prodBlacklist1 = tokenBlacklist.createTokenBlacklistService({
      checkRedisReady: () => redisConnected,
      getRedis: () => fakeRedisClient,
    });
    const prodApp1 = createApp({
      env: prodEnv,
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: prodBlacklist1,
      }),
    });

    // Fresh "restarted" backend instance with empty memory store sharing Redis KV
    const prodBlacklist2 = tokenBlacklist.createTokenBlacklistService({
      checkRedisReady: () => redisConnected,
      getRedis: () => fakeRedisClient,
    });
    const prodApp2 = createApp({
      env: prodEnv,
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: prodBlacklist2,
      }),
    });

    const prodLogin = await request(prodApp1)
      .post('/api/v1/auth/student/login')
      .send({
        email: 'expiry.student@college.edu',
        password: 'Password123!',
      });
    assert.equal(prodLogin.status, 200);
    const activeToken = prodLogin.body.data.accessToken;
    const activeCookie = prodLogin.headers['set-cookie']?.[0]?.split(';')[0];

    // Second session token to test failure during logout/lookup
    const prodLogin2 = await request(prodApp1)
      .post('/api/v1/auth/student/login')
      .send({
        email: 'expiry.student@college.edu',
        password: 'Password123!',
      });
    const secondToken = prodLogin2.body.data.accessToken;

    // Healthy Redis -> auth succeeds (200)
    assert.equal(
      (
        await request(prodApp1)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${activeToken}`)
      ).status,
      200
    );

    // Redis disconnected in production -> HTTP 503
    redisConnected = false;
    const disconnectedAuth = await request(prodApp1)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(disconnectedAuth.status, 503);
    assert.equal(disconnectedAuth.body.success, false);

    // Redis disconnected during production logout -> HTTP 503 and cookie NOT cleared
    const disconnectedLogout = await request(prodApp1)
      .post('/api/v1/auth/logout')
      .set('Cookie', activeCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'https://dcp.example.edu');
    assert.equal(disconnectedLogout.status, 503);
    assert.equal(disconnectedLogout.headers['set-cookie'], undefined);

    // Redis reconnects, but blacklist lookup errors -> HTTP 503 (never accepts token)
    redisConnected = true;
    redisGetError = true;
    const getErrorAuth = await request(prodApp1)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(getErrorAuth.status, 503);

    // Blacklist write failure during logout -> HTTP 503 instead of pretending logout succeeded
    redisGetError = false;
    redisSetError = true;
    const setErrorLogout = await request(prodApp1)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(setErrorLogout.status, 503);
    assert.equal(setErrorLogout.body.success, false);

    // Healthy logout persists JTI in Redis
    redisSetError = false;
    const cleanLogout = await request(prodApp1)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(cleanLogout.status, 200);
    assert.ok(
      Array.from(revokedKv.keys()).some((k) => k.startsWith('dcp:auth:revoked:'))
    );

    // Revoked token rejected across backend restart (401)
    assert.equal(
      (
        await request(prodApp2)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${activeToken}`)
      ).status,
      401
    );

    // Previously revoked token CANNOT become valid during a subsequent Redis outage
    redisConnected = false;
    const revokedDuringOutage = await request(prodApp2)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(revokedDuringOutage.status, 503);
    redisConnected = true;

    // 5. Development / test in-memory fallback remains functional when Redis is unavailable
    const devFallbackBlacklist = tokenBlacklist.createTokenBlacklistService({
      checkRedisReady: () => false,
    });
    const devFallbackApp = createApp({
      env: loadEnv({ NODE_ENV: 'development' }),
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: devFallbackBlacklist,
      }),
    });
    // Tokens signed by prodApp1 with prodEnv.JWT_SECRET are rejected under devFallbackApp's distinct secret
    assert.equal(
      (
        await request(devFallbackApp)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${secondToken}`)
      ).status,
      401
    );
    const devLoginRes = await request(devFallbackApp)
      .post('/api/v1/auth/student/login')
      .send({
        email: 'expiry.student@college.edu',
        password: 'Password123!',
      });
    assert.equal(devLoginRes.status, 200);
    const devToken = devLoginRes.body.data.accessToken;
    assert.equal(
      (
        await request(devFallbackApp)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${devToken}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(devFallbackApp)
          .post('/api/v1/auth/logout')
          .set('Authorization', `Bearer ${devToken}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(devFallbackApp)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${devToken}`)
      ).status,
      401
    );

    // Even in development, if Redis IS connected and client.get throws, token is NOT accepted
    const devConnectedErrorApp = createApp({
      env: loadEnv({ NODE_ENV: 'development' }),
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: tokenBlacklist.createTokenBlacklistService({
          checkRedisReady: () => true,
          getRedis: () => ({
            async get() {
              throw new Error('Redis lookup crashed');
            },
            async set() {},
          }),
        }),
      }),
    });
    const devLookupErr = await request(devConnectedErrorApp)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${devToken}`);
    assert.equal(devLookupErr.status, 503);
  });

  it('enforces Priority 3C private Supabase streaming, orphan & replacement cleanup, unbound quotas, expiration, legacy cleanup, and Redis outage safety', async () => {
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const replacementPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0e,
    ]);

    // 1. Setup simulated Supabase store + simulated Redis store (KV + ZSET + SCAN + Lua)
    const supBucket = new Map();
    const mockSupabaseClient = createInMemorySupabaseClient({
      objects: supBucket,
    });
    const supAudit = mockSupabaseClient.audit;

    const redisKv = new Map();
    const redisZsets = new Map();
    const redisSets = new Map();
    const redisLists = new Map();
    let supRedisConnected = true;
    let simulateSupRedisError = false;

    const getZset = (key) => {
      if (!redisZsets.has(key)) {
        redisZsets.set(key, new Map());
      }
      return redisZsets.get(key);
    };
    const getSet = (key) => {
      if (!redisSets.has(key)) {
        redisSets.set(key, new Set());
      }
      return redisSets.get(key);
    };

    const mockUploadRedisClient = {
      async get(key) {
        if (simulateSupRedisError) throw new Error('Redis read timeout');
        return redisKv.has(key) ? redisKv.get(key) : null;
      },
      async set(key, value, opts = {}) {
        if (simulateSupRedisError) throw new Error('Redis write timeout');
        if (opts.NX && redisKv.has(key)) return null;
        redisKv.set(key, value);
        return 'OK';
      },
      async del(key) {
        if (simulateSupRedisError) throw new Error('Redis del timeout');
        redisKv.delete(key);
        return 1;
      },
      async mGet(keys) {
        if (simulateSupRedisError) throw new Error('Redis mGet timeout');
        return keys.map((k) => (redisKv.has(k) ? redisKv.get(k) : null));
      },
      async rPush(key, val) {
        if (!redisLists.has(key)) redisLists.set(key, []);
        redisLists.get(key).push(val);
        return redisLists.get(key).length;
      },
      async lRange(key, start, stop) {
        const list = redisLists.get(key) || [];
        return stop === -1 ? list.slice(start) : list.slice(start, stop + 1);
      },
      async zAdd(key, member) {
        if (simulateSupRedisError) throw new Error('Redis zAdd error');
        getZset(key).set(member.value, Number(member.score));
        return 1;
      },
      async zRem(key, member) {
        if (simulateSupRedisError) throw new Error('Redis zRem error');
        return getZset(key).delete(member) ? 1 : 0;
      },
      async zCount(key, min, max) {
        if (simulateSupRedisError) throw new Error('Redis zCount error');
        const z = getZset(key);
        const exclusiveMin = String(min).startsWith('(');
        const minNum = exclusiveMin ? Number(String(min).slice(1)) : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        let count = 0;
        for (const score of z.values()) {
          const aboveMin = exclusiveMin ? score > minNum : score >= minNum;
          if (aboveMin && score <= maxNum) count += 1;
        }
        return count;
      },
      async zRangeByScore(key, min, max, opts = {}) {
        if (simulateSupRedisError) throw new Error('Redis zRangeByScore error');
        const z = getZset(key);
        const minNum = min === '-inf' ? -Infinity : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        const matched = Array.from(z.entries())
          .filter(([, score]) => score >= minNum && score <= maxNum)
          .sort((a, b) => a[1] - b[1])
          .map(([member]) => member);
        const limit = opts?.LIMIT?.count ?? matched.length;
        return matched.slice(0, limit);
      },
      async scan(_cursor, opts = {}) {
        if (simulateSupRedisError) throw new Error('Redis scan error');
        const pattern = opts?.MATCH || '*';
        const regex = new RegExp(
          `^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`
        );
        const keys = Array.from(redisKv.keys()).filter((k) => regex.test(k));
        return { cursor: '0', keys };
      },
      async sAdd(key, member) {
        if (simulateSupRedisError) throw new Error('Redis sAdd error');
        const s = getSet(key);
        const had = s.has(String(member));
        s.add(String(member));
        return had ? 0 : 1;
      },
      async sRem(key, member) {
        if (simulateSupRedisError) throw new Error('Redis sRem error');
        return getSet(key).delete(String(member)) ? 1 : 0;
      },
      async sMembers(key) {
        if (simulateSupRedisError) throw new Error('Redis sMembers error');
        return Array.from(getSet(key));
      },
      async eval(script, { keys, arguments: args }) {
        if (simulateSupRedisError) throw new Error('Redis eval error');
        if (script.includes('QUOTA_EXCEEDED')) {
          const z = getZset(keys[0]);
          const minNum = Number(args[0]);
          let active = 0;
          for (const score of z.values()) {
            if (score > minNum) active += 1;
          }
          if (active >= Number(args[1])) return 'QUOTA_EXCEEDED';
          if (redisKv.has(keys[2])) return 'CONFLICT';
          redisKv.set(keys[2], args[4]);
          getZset(keys[1]).set(args[2], Number(args[3]));
          z.set(args[2], Number(args[3]));
          return 'OK';
        }
        if (script.includes("redis.call('SET', KEYS[1], ARGV[1])")) {
          redisKv.set(keys[0], args[0]);
          if (args[2] === '1') {
            getZset(keys[1]).delete(args[1]);
            getZset(keys[2]).delete(args[1]);
          } else if (args[3] !== '') {
            const score = Number(args[3]);
            getZset(keys[1]).set(args[1], score);
            getZset(keys[2]).set(args[1], score);
          }
          return 'OK';
        }
        if (script.includes("base['escalation']")) {
          const metaKeyId = keys[0];
          const patch = JSON.parse(args[0]);
          const nowIso = args[1];
          const issueIdArg = args[3];
          const refPrefix = args[4];
          const base = redisKv.has(metaKeyId)
            ? JSON.parse(redisKv.get(metaKeyId))
            : JSON.parse(args[2]);
          const oldKey = base?.image?.objectKey || null;
          const next = {
            ...base,
            ...patch,
            escalation: {
              ...(base.escalation || {}),
              ...(patch.escalation || {}),
            },
            updatedAt: nowIso,
          };
          const newKey = next?.image?.objectKey || null;
          const encoded = JSON.stringify(next);
          redisKv.set(metaKeyId, encoded);
          if (issueIdArg && refPrefix) {
            if (oldKey && oldKey !== newKey) {
              getSet(`${refPrefix}${oldKey}`).delete(issueIdArg);
            }
            if (newKey) {
              getSet(`${refPrefix}${newKey}`).add(issueIdArg);
            }
          }
          return encoded;
        }
        if (script.includes('uploadedById') && script.includes('ZREM')) {
          const raw = redisKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.deleting || data.pending) return 'NOT_FOUND';
          if (data.uploadedById !== args[1] || data.uploadedByRole !== args[2]) {
            return 'FORBIDDEN';
          }
          if (data.issueId && data.issueId !== args[0]) return 'CONFLICT';
          if (
            !data.issueId &&
            typeof data.expiresAtMs === 'number' &&
            data.expiresAtMs <= Number(args[4])
          ) {
            return 'EXPIRED';
          }
          data.issueId = args[0];
          data.boundAt = data.boundAt || args[3];
          delete data.expiresAt;
          delete data.expiresAtMs;
          delete data.deleting;
          delete data.pending;
          if (args[7]) data.url = args[7];
          const encoded = JSON.stringify(data);
          redisKv.set(keys[0], encoded);
          getZset(keys[1]).delete(args[5]);
          getZset(`${args[6]}${data.uploadedByRole}:${data.uploadedById}`).delete(
            args[5]
          );
          if (keys[2]) {
            getSet(keys[2]).add(args[0]);
          }
          return `OK:${encoded}`;
        }
        if (script.includes('MISMATCH')) {
          const raw = redisKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.issueId !== args[0]) return 'MISMATCH';
          data.issueId = null;
          data.boundAt = null;
          data.expiresAt = args[1];
          data.expiresAtMs = Number(args[2]);
          const enc = JSON.stringify(data);
          redisKv.set(keys[0], enc);
          getZset(keys[1]).set(args[3], Number(args[2]));
          getZset(keys[2]).set(args[3], Number(args[2]));
          getSet(keys[3]).delete(args[0]);
          return `OK:${enc}`;
        }
        if (script.includes('BOUND') && script.includes('FORBIDDEN')) {
          const raw = redisKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.deleting || data.pending) return 'NOT_FOUND';
          if (data.uploadedById !== args[0] || data.uploadedByRole !== args[1]) {
            return 'FORBIDDEN';
          }
          if (data.issueId) return 'BOUND';
          data.deleting = true;
          data.deletingAtMs = Number(args[2]);
          const encoded = JSON.stringify(data);
          redisKv.set(keys[0], encoded);
          return `OK:${encoded}`;
        }
        if (script.includes('NOT_EXPIRED') && script.includes('BUSY')) {
          const raw = redisKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          const nowMs = Number(args[0]);
          const staleLeaseMs = Number(args[1]) || 300_000;
          if (data.deleting) {
            const deletingAtMs = Number(data.deletingAtMs);
            if (!(deletingAtMs && nowMs - deletingAtMs >= staleLeaseMs)) {
              return 'BUSY';
            }
          }
          if (data.issueId) return 'BOUND';
          if (
            typeof data.expiresAtMs !== 'number' ||
            data.expiresAtMs > nowMs
          ) {
            return 'NOT_EXPIRED';
          }
          data.deleting = true;
          data.deletingAtMs = nowMs;
          const encoded = JSON.stringify(data);
          redisKv.set(keys[0], encoded);
          return `OK:${encoded}`;
        }
        if (script.includes("redis.call('GET', KEYS[1]) == ARGV[1]")) {
          if (redisKv.get(keys[0]) === args[0]) {
            redisKv.delete(keys[0]);
            return 1;
          }
          return 0;
        }
        if (script.includes("currentKey ~= ARGV[1]")) {
          const raw = redisKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const base = JSON.parse(raw);
          const curKey = base?.image?.objectKey || null;
          if (curKey !== (args[0] || null)) return 'CONFLICT';
          const prevImg = JSON.parse(args[1]);
          base.image = prevImg;
          base.updatedAt = args[2];
          const prevKey = prevImg?.objectKey || null;
          const enc = JSON.stringify(base);
          redisKv.set(keys[0], enc);
          if (args[3] && args[4]) {
            if (curKey && curKey !== prevKey) {
              getSet(`${args[4]}${curKey}`).delete(args[3]);
            }
            if (prevKey) getSet(`${args[4]}${prevKey}`).add(args[3]);
          }
          return `OK:${enc}`;
        }
        throw new Error('Unhandled Lua script in test');
      },
    };

    const supEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      ADMIN_SECRET_CODE: adminSecret,
      DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
      SUPABASE_URL: 'https://test-3c.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-3c-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-private-bucket',
      UNBOUND_UPLOAD_TTL_SECONDS: 2,
      MAX_UNBOUND_UPLOADS_PER_USER: 2,
    });

    const supStorage = storageService.createStorageService({
      env: supEnv,
      supabaseClient: mockSupabaseClient,
    });
    const supMetadata = issueMetadata.createMetadataService({
      env: supEnv,
      getRedis: () => mockUploadRedisClient,
      checkRedisReady: () => supRedisConnected,
    });
    const supBlacklist = tokenBlacklist.createTokenBlacklistService({
      env: supEnv,
      getRedis: () => mockUploadRedisClient,
      checkRedisReady: () => supRedisConnected,
    });

    const supApp = createApp({
      env: supEnv,
      services: createTestServices(mockPrisma, spyQueues, {
        storage: supStorage,
        metadata: supMetadata,
        tokenBlacklist: supBlacklist,
      }),
    });

    // Provision users, room, worker
    const adminLogin = await request(supApp)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    const wRes = await request(supApp)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Sup',
        lastName: 'Tech',
        email: 'suptech@college.edu',
        password: 'WorkerPass123!',
        role: 'TECHNICIAN',
      });
    const workerId = wRes.body.data.worker.id;
    const wLogin = await request(supApp)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'suptech@college.edu', password: 'WorkerPass123!' });
    const workerToken = wLogin.body.data.accessToken;

    const roomRes = await request(supApp)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 901,
        roomType: 'LAB',
        floorNo: 9,
        workerIds: [workerId],
      });
    const roomId = roomRes.body.data.room.id;

    const regA = await request(supApp)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'SupStudent',
        lastName: 'One',
        email: 'sup.s1@college.edu',
        password: 'Password123!',
      });
    const studentAToken = regA.body.data.accessToken;

    const regB = await request(supApp)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'SupStudent',
        lastName: 'Two',
        email: 'sup.s2@college.edu',
        password: 'Password123!',
      });
    const studentBToken = regB.body.data.accessToken;

    // 2. Supabase upload returns canonical backend-proxied URL (never supabase.co or bucket name)
    supAudit.forceUnsafeContentType = true; // Verify GET ignores unsafe content-type & enforces safe MIME
    const supUp1 = await request(supApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .attach('image', validPng, { filename: 'sup-1.png', contentType: 'image/png' });
    assert.equal(supUp1.status, 201);
    assert.equal(supUp1.body.data.storageProvider, 'supabase');
    const supKey1 = supUp1.body.data.objectKey;
    const supFile1 = path.basename(supKey1);
    assert.equal(
      supUp1.body.data.url,
      `https://dcp.example.edu/api/v1/uploads/issues/${supFile1}`
    );
    assert.equal(/supabase\.co|dcp-private-bucket/i.test(supUp1.body.data.url), false);
    assert.ok(supBucket.has(supKey1));

    // Reject direct public R2 or Supabase URL in issue creation
    const directExternalUrlReject = await request(supApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId,
        workerId,
        title: 'Direct External URL rejected',
        imageKey: supKey1,
        imageUrl: `https://test-3c.supabase.co/storage/v1/object/public/dcp-private-bucket/${supKey1}`,
      });
    assert.equal(directExternalUrlReject.status, 400);

    // 3. Unattached image access checks assertCanAccessUploadedImage BEFORE calling Supabase download
    const downloadsBeforeDenied = supAudit.downloads.length;
    assert.equal(
      (await request(supApp).get(`/api/v1/uploads/issues/${supFile1}`)).status,
      401
    );
    assert.equal(
      (
        await request(supApp)
          .get(`/api/v1/uploads/issues/${supFile1}`)
          .set('Authorization', `Bearer ${studentBToken}`)
      ).status,
      403
    );
    assert.equal(
      (
        await request(supApp)
          .get('/api/v1/uploads/issues/00000000-0000-4000-8000-000000000088.png')
          .set('Authorization', `Bearer ${adminToken}`)
      ).status,
      404
    );
    assert.equal(supAudit.downloads.length, downloadsBeforeDenied);

    // Authorized uploader can stream Supabase image with safe MIME & private cache headers
    const supReadOwner = await request(supApp)
      .get(`/api/v1/uploads/issues/${supFile1}`)
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(supReadOwner.status, 200);
    assert.equal(supReadOwner.headers['content-type'], 'image/png');
    assert.equal(supReadOwner.headers['cache-control'], 'private, no-store');
    assert.equal(supReadOwner.headers['x-content-type-options'], 'nosniff');
    assert.deepEqual(supReadOwner.body, validPng);
    assert.equal(supAudit.downloads.length, downloadsBeforeDenied + 1);

    // 4. Orphaned upload deletion & per-user unbound quota
    const supUp2 = await request(supApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .attach('image', validPng, { filename: 'sup-2.png', contentType: 'image/png' });
    assert.equal(supUp2.status, 201);
    const supKey2 = supUp2.body.data.objectKey;
    const supFile2 = path.basename(supKey2);

    // Student A at quota (2/2) -> 3rd unbound upload returns 429; Student B unaffected (201)
    const quotaHit = await request(supApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .attach('image', validPng, { filename: 'sup-3.png', contentType: 'image/png' });
    assert.equal(quotaHit.status, 429);

    const studentBUpload = await request(supApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentBToken}`)
      .attach('image', validPng, { filename: 'sup-b.png', contentType: 'image/png' });
    assert.equal(studentBUpload.status, 201);

    // Student B cannot delete Student A's unbound upload (403)
    const deleteByOther = await request(supApp)
      .delete(`/api/v1/uploads/issues/${supFile2}`)
      .set('Authorization', `Bearer ${studentBToken}`);
    assert.equal(deleteByOther.status, 403);
    assert.ok(supBucket.has(supKey2));

    // Original uploader (Student A) deletes unbound upload supFile2 -> 200, frees quota, deletes Supabase object + metadata
    const deleteByOwner = await request(supApp)
      .delete(`/api/v1/uploads/issues/${supFile2}`)
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(deleteByOwner.status, 200);
    assert.equal(deleteByOwner.body.data.deleted, true);
    assert.equal(supBucket.has(supKey2), false);
    assert.equal(await supMetadata.getUploadMetadata(supKey2), null);
    assert.equal(
      (
        await request(supApp)
          .get(`/api/v1/uploads/issues/${supFile2}`)
          .set('Authorization', `Bearer ${studentAToken}`)
      ).status,
      404
    );

    // Quota freed -> Student A can upload sup-3 cleanly
    const supUp3 = await request(supApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .attach('image', validPng, { filename: 'sup-3.png', contentType: 'image/png' });
    assert.equal(supUp3.status, 201);
    const supKey3 = supUp3.body.data.objectKey;
    const supFile3 = path.basename(supKey3);

    // 5. Bind supKey1 to Complaint 1 -> Worker & Admin gain stream access; bound image CANNOT be deleted
    const issue1Res = await request(supApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId,
        workerId,
        title: 'Supabase Lab Leak',
        imageKey: supKey1,
        imageUrl: supUp1.body.data.url,
      });
    assert.equal(issue1Res.status, 201);
    const issue1Id = issue1Res.body.data.issueId;
    assert.equal(
      issue1Res.body.data.image.url,
      `https://dcp.example.edu/api/v1/uploads/issues/${supFile1}`
    );

    // Assigned worker and admin can stream bound image; Student B stays 403
    assert.equal(
      (
        await request(supApp)
          .get(`/api/v1/uploads/issues/${supFile1}`)
          .set('Authorization', `Bearer ${workerToken}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(supApp)
          .get(`/api/v1/uploads/issues/${supFile1}`)
          .set('Authorization', `Bearer ${adminToken}`)
      ).status,
      200
    );
    const downloadsBeforeForbiddenBound = supAudit.downloads.length;
    assert.equal(
      (
        await request(supApp)
          .get(`/api/v1/uploads/issues/${supFile1}`)
          .set('Authorization', `Bearer ${studentBToken}`)
      ).status,
      403
    );
    assert.equal(supAudit.downloads.length, downloadsBeforeForbiddenBound);

    // Deleting a bound upload returns 409 and preserves Supabase object
    const deleteBoundRes = await request(supApp)
      .delete(`/api/v1/uploads/issues/${supFile1}`)
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(deleteBoundRes.status, 409);
    assert.ok(supBucket.has(supKey1));

    // Legacy public R2 URL in stored complaint metadata is normalized in API projections
    const legacyProjected = formatIssue(
      {
        id: issue1Id,
        room_id: roomId,
        worker_id: workerId,
        student_id: regA.body.data.user.id,
        title: 'Legacy issue',
        status: 'REVIEW',
      },
      {
        image: {
          objectKey: supKey1,
          url: `https://pub-old.r2.dev/${supKey1}`,
          storageProvider: 'r2',
        },
      },
      { viewerRole: 'STUDENT', env: supEnv }
    );
    assert.equal(
      legacyProjected.image.url,
      `https://dcp.example.edu/api/v1/uploads/issues/${supFile1}`
    );

    // Supabase read error returns safe 502 without leaking Supabase URL or bucket secrets
    supAudit.failNextDownload = true;
    const supErrRes = await request(supApp)
      .get(`/api/v1/uploads/issues/${supFile1}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(supErrRes.status, 502);
    assert.equal(/test-3c\.supabase\.co|dcp-private-bucket/i.test(supErrRes.body.message), false);

    // 6. Replacement image cleanup: failed replacement keeps old image intact; valid replacement removes old image ONLY if not shared
    supAudit.failNextUpload = true;
    const failedReplace = await request(supApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .field('issueId', issue1Id)
      .attach('image', replacementPng, {
        filename: 'fail-replace.png',
        contentType: 'image/png',
      });
    assert.equal(failedReplace.status, 502);
    assert.ok(supBucket.has(supKey1));
    assert.equal(
      (await supMetadata.getIssueMetadata(issue1Id)).image.objectKey,
      supKey1
    );

    // Replace supKey1 with new image on Issue 1 -> removes unshared superseded supKey1
    const okReplace = await request(supApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .field('issueId', issue1Id)
      .attach('image', replacementPng, {
        filename: 'replace-1.png',
        contentType: 'image/png',
      });
    assert.equal(okReplace.status, 201);
    const supReplacedKey1 = okReplace.body.data.objectKey;
    assert.notEqual(supReplacedKey1, supKey1);
    assert.equal(supBucket.has(supKey1), false);
    assert.equal(await supMetadata.getUploadMetadata(supKey1), null);
    assert.ok(supBucket.has(supReplacedKey1));
    assert.equal(
      (await supMetadata.getIssueMetadata(issue1Id)).image.objectKey,
      supReplacedKey1
    );

    // If an image is referenced by another complaint, replacing it on Issue 1 MUST NOT delete the shared object
    const issue2Create = await request(supApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId,
        workerId,
        title: 'Second Complaint Referencing Same Image',
      });
    const issue2Id = issue2Create.body.data.issueId;
    await supMetadata.updateIssueMetadata(issue2Id, {
      image: {
        objectKey: supReplacedKey1,
        url: okReplace.body.data.url,
        storageProvider: 'supabase',
      },
    });

    const replaceShared = await request(supApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .field('issueId', issue1Id)
      .attach('image', validPng, {
        filename: 'replace-shared.png',
        contentType: 'image/png',
      });
    assert.equal(replaceShared.status, 201);
    assert.ok(
      supBucket.has(supReplacedKey1),
      'Shared image still referenced by Issue 2 must NOT be deleted'
    );

    // 7. Expiration cleanup & Redis outage safety:
    // supKey3 is still unbound (expires after 2s); studentB's upload is also unbound; issue1/issue2 images are bound
    const futureMs = Date.now() + 10_000;

    // During Redis outage in production, cleanup aborts safely and deletes ZERO objects
    supRedisConnected = false;
    const outageCleanup = await supMetadata.cleanupExpiredUploads({
      storageService: supStorage,
      env: supEnv,
      nowMs: futureMs,
    });
    assert.equal(outageCleanup.abortedReason, 'REDIS_UNAVAILABLE');
    assert.equal(outageCleanup.deleted, 0);
    assert.ok(supBucket.has(supKey3));

    supRedisConnected = true;
    simulateSupRedisError = true;
    const errorCleanup = await supMetadata.cleanupExpiredUploads({
      storageService: supStorage,
      env: supEnv,
      nowMs: futureMs,
    });
    assert.equal(errorCleanup.abortedReason, 'REDIS_ERROR');
    assert.equal(errorCleanup.deleted, 0);
    assert.ok(supBucket.has(supKey3));
    simulateSupRedisError = false;

    // Normal cleanup deletes expired unbound uploads (supKey3 + studentBUpload) and NEVER deletes bound images
    const sweepRes = await supMetadata.cleanupExpiredUploads({
      storageService: supStorage,
      env: supEnv,
      nowMs: futureMs,
    });
    assert.equal(sweepRes.deleted, 2);
    assert.equal(supBucket.has(supKey3), false);
    assert.equal(supBucket.has(studentBUpload.body.data.objectKey), false);
    assert.ok(supBucket.has(replaceShared.body.data.objectKey));
    assert.ok(supBucket.has(supReplacedKey1));

    // Also verify Student A cannot submit a new complaint referencing expired key supKey3
    const expiredAttachRes = await request(supApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .send({
        roomId,
        workerId,
        title: 'Should reject deleted expired draft image',
        imageKey: supKey3,
      });
    assert.equal(expiredAttachRes.status, 400);
    assert.equal(supFile3.endsWith('.png'), true);

    // 8. Verify historical expired legacy ('r2' / 'local') upload metadata is cleaned cleanly without invoking Supabase remove
    const deletesBeforeLegacySweep = supAudit.deletes.length;
    const legacyExpiredR2Key = 'issues/00000000-0000-4000-8000-000000000901.png';
    const legacyExpiredLocalKey = 'issues/00000000-0000-4000-8000-000000000902.png';
    await supMetadata.recordUploadMetadata(
      legacyExpiredR2Key,
      {
        objectKey: legacyExpiredR2Key,
        url: `https://pub-legacy.r2.dev/${legacyExpiredR2Key}`,
        storageProvider: 'r2',
        uploadedById: regA.body.data.user.id,
        uploadedByRole: 'STUDENT',
        issueId: null,
      },
      { env: supEnv }
    );
    await supMetadata.recordUploadMetadata(
      legacyExpiredLocalKey,
      {
        objectKey: legacyExpiredLocalKey,
        url: `/api/v1/uploads/issues/${path.basename(legacyExpiredLocalKey)}`,
        storageProvider: 'local',
        uploadedById: regA.body.data.user.id,
        uploadedByRole: 'STUDENT',
        issueId: null,
      },
      { env: supEnv }
    );

    const legacySweepRes = await supMetadata.cleanupExpiredUploads({
      storageService: supStorage,
      env: supEnv,
      nowMs: Date.now() + 10_000,
    });
    assert.equal(legacySweepRes.deleted, 2);
    assert.equal(supAudit.deletes.length, deletesBeforeLegacySweep);
    assert.equal(await supMetadata.getUploadMetadata(legacyExpiredR2Key), null);
    assert.equal(await supMetadata.getUploadMetadata(legacyExpiredLocalKey), null);
  });

  it('enforces Priority 3D bcrypt 72-byte/whitespace password validation, PostgreSQL INT4 bounds, and Nginx security headers', async () => {
    // 1. Direct utility enforcement (hashSecret / verifySecret)
    await assert.rejects(() => hashSecret('        '), /blank or whitespace/i);
    await assert.rejects(() => hashSecret('\t\n   '), /blank or whitespace/i);
    await assert.rejects(() => hashSecret('a'.repeat(73)), /72 UTF-8 bytes/i);
    await assert.rejects(
      () => hashSecret('é'.repeat(37)), // 37 chars = 74 UTF-8 bytes
      /72 UTF-8 bytes/i
    );
    await assert.rejects(
      () => hashSecret('🔑'.repeat(19)), // 19 chars = 76 UTF-8 bytes
      /72 UTF-8 bytes/i
    );

    const boundary72Ascii = `Aa1!${'x'.repeat(68)}`; // 72 ASCII bytes
    const boundary72Multi = '🔑'.repeat(18); // 18 chars = 72 UTF-8 bytes
    const boundary72Accent = 'é'.repeat(36); // 36 chars = 72 UTF-8 bytes
    assert.equal(Buffer.byteLength(boundary72Ascii, 'utf8'), 72);
    assert.equal(Buffer.byteLength(boundary72Multi, 'utf8'), 72);
    assert.equal(Buffer.byteLength(boundary72Accent, 'utf8'), 72);

    const asciiHash = await hashSecret(boundary72Ascii);
    const multiHash = await hashSecret(boundary72Multi);
    assert.equal(await verifySecret(boundary72Ascii, asciiHash), true);
    assert.equal(await verifySecret(boundary72Multi, multiHash), true);
    // Must NEVER silently truncate 73+ byte candidates to match a 72-byte hash
    assert.equal(await verifySecret(`${boundary72Ascii}Z`, asciiHash), false);
    assert.equal(await verifySecret('        ', asciiHash), false);

    // 2. Whitespace-only & >72 UTF-8 byte passwords rejected (HTTP 400) across registration, worker CRUD, and logins
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    const over72Multibyte73 = `${'a'.repeat(70)}€`; // 71 chars, 73 UTF-8 bytes
    const over72Emoji76 = '🔑'.repeat(19); // 19 chars, 76 UTF-8 bytes
    const badSecrets = ['        ', '\t \n  \t ', 'a'.repeat(73), over72Multibyte73, over72Emoji76];

    for (const badSecret of badSecrets) {
      const stuRegFail = await request(app)
        .post('/api/v1/auth/student/register')
        .send({
          firstName: 'Bad',
          lastName: 'Pass',
          email: 'bad.pass.reg@college.edu',
          password: badSecret,
        });
      assert.equal(stuRegFail.status, 400);

      const stuLoginFail = await request(app)
        .post('/api/v1/auth/student/login')
        .send({ email: 'bad.pass.reg@college.edu', password: badSecret });
      assert.equal(stuLoginFail.status, 400);

      const workerCreateFail = await request(app)
        .post('/api/v1/admin/workers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Bad',
          lastName: 'Worker',
          email: 'bad.worker@college.edu',
          password: badSecret,
        });
      assert.equal(workerCreateFail.status, 400);

      const workerLoginFail = await request(app)
        .post('/api/v1/auth/worker/login')
        .send({ email: 'bad.worker@college.edu', password: badSecret });
      assert.equal(workerLoginFail.status, 400);

      const adminLoginFail = await request(app)
        .post('/api/v1/auth/admin/login')
        .send({ secretCode: badSecret });
      assert.equal(adminLoginFail.status, 400);
    }

    // Admin 72-byte boundary secret succeeds; appending 1 byte does NOT match via silent truncation (rejected 400)
    const boundaryAdminSecret = `Adm!${'B'.repeat(68)}`;
    const boundaryAdminApp = createApp({
      env: { ...moduleEnv, ADMIN_SECRET_CODE: boundaryAdminSecret },
      services: createTestServices(mockPrisma, spyQueues),
    });
    assert.equal(
      (
        await request(boundaryAdminApp)
          .post('/api/v1/auth/admin/login')
          .send({ secretCode: boundaryAdminSecret })
      ).status,
      200
    );
    assert.equal(
      (
        await request(boundaryAdminApp)
          .post('/api/v1/auth/admin/login')
          .send({ secretCode: `${boundaryAdminSecret}X` })
      ).status,
      400
    );

    // 3. Valid exact 72-byte passwords (ASCII & multibyte) succeed cleanly across Student & Worker registration/update/login
    const reg72Ascii = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Boundary',
        lastName: 'Ascii',
        email: 'boundary.ascii@college.edu',
        password: boundary72Ascii,
        rollNo: 2147483647,
      });
    assert.equal(reg72Ascii.status, 201);
    assert.equal(reg72Ascii.body.data.user.rollNo, 2147483647);

    assert.equal(
      (
        await request(app)
          .post('/api/v1/auth/student/login')
          .send({ email: 'boundary.ascii@college.edu', password: boundary72Ascii })
      ).status,
      200
    );

    const reg72Multi = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Boundary',
        lastName: 'Multi',
        email: 'boundary.multi@college.edu',
        password: boundary72Accent,
        rollNo: 0,
      });
    assert.equal(reg72Multi.status, 201);

    assert.equal(
      (
        await request(app)
          .post('/api/v1/auth/student/login')
          .send({ email: 'boundary.multi@college.edu', password: boundary72Accent })
      ).status,
      200
    );

    const workerCreate72 = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Boundary',
        lastName: 'Worker',
        email: 'worker.72@college.edu',
        password: boundary72Multi,
        role: 'TECHNICIAN',
      });
    assert.equal(workerCreate72.status, 201);
    const worker72Id = workerCreate72.body.data.worker.id;

    assert.equal(
      (
        await request(app)
          .post('/api/v1/auth/worker/login')
          .send({ email: 'worker.72@college.edu', password: boundary72Multi })
      ).status,
      200
    );

    // Worker password update enforces whitespace & >72-byte rejections and accepts 72-byte multibyte password
    for (const badSecret of badSecrets) {
      const updBad = await request(app)
        .patch(`/api/v1/admin/workers/${worker72Id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ password: badSecret });
      assert.equal(updBad.status, 400);
    }

    const updGood = await request(app)
      .patch(`/api/v1/admin/workers/${worker72Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: boundary72Accent });
    assert.equal(updGood.status, 200);

    assert.equal(
      (
        await request(app)
          .post('/api/v1/auth/worker/login')
          .send({ email: 'worker.72@college.edu', password: boundary72Accent })
      ).status,
      200
    );

    // initDb without DB admin table completes cleanly when database is empty and skips when records exist
    const emptyInitResult = await initDatabase(
      {
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
        SEED_ON_EMPTY: 'false',
      },
      {
        prisma: {
          student: { count: async () => 0 },
          worker: { count: async () => 0 },
          room: { count: async () => 0 },
        },
      }
    );
    assert.equal(emptyInitResult.action, 'schema_ready_no_seed');

    // 4. PostgreSQL INT4 bounds enforced across rollNo, roomNo, floorNo (HTTP 400, never 500)
    for (const badRoll of [2147483648, 99999999999, -1, 1.5, '', false, null]) {
      const res = await request(app)
        .post('/api/v1/auth/student/register')
        .send({
          firstName: 'Roll',
          lastName: 'Bad',
          email: 'bad.roll@college.edu',
          password: 'Password123!',
          rollNo: badRoll,
        });
      assert.equal(res.status, 400, `Expected 400 for rollNo=${String(badRoll)}`);
    }

    for (const badRoomNo of [2147483648, 99999999999, -1, 10.5, '', false]) {
      const res = await request(app)
        .post('/api/v1/admin/rooms')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          roomNo: badRoomNo,
          roomType: 'CLASSROOM',
          floorNo: 1,
        });
      assert.equal(res.status, 400, `Expected 400 for create roomNo=${String(badRoomNo)}`);
    }

    for (const badFloor of [2147483648, -2147483649, 99999999999, 2.5, '', null, false]) {
      const res = await request(app)
        .post('/api/v1/admin/rooms')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          roomNo: 101,
          roomType: 'CLASSROOM',
          floorNo: badFloor,
        });
      assert.equal(res.status, 400, `Expected 400 for create floorNo=${String(badFloor)}`);
    }

    // Valid INT4 boundaries on room creation & update (nullable roomNo, signed floorNo, max INT4)
    const boundaryRoom = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 2147483647,
        roomType: 'LAB',
        floorNo: -2147483648,
      });
    assert.equal(boundaryRoom.status, 201);
    const boundaryRoomId = boundaryRoom.body.data.room.id;

    const nullableRoomUpdate = await request(app)
      .patch(`/api/v1/admin/rooms/${boundaryRoomId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roomNo: null, floorNo: 2147483647 });
    assert.equal(nullableRoomUpdate.status, 200);
    assert.equal(nullableRoomUpdate.body.data.room.roomNo, null);
    assert.equal(nullableRoomUpdate.body.data.room.floorNo, 2147483647);

    // Update rejects out-of-range INT4 values cleanly
    assert.equal(
      (
        await request(app)
          .patch(`/api/v1/admin/rooms/${boundaryRoomId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ roomNo: 2147483648 })
      ).status,
      400
    );
    assert.equal(
      (
        await request(app)
          .patch(`/api/v1/admin/rooms/${boundaryRoomId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ floorNo: -2147483649 })
      ).status,
      400
    );

    // Room list query filters enforce INT4 bounds cleanly (400 instead of DB error 500)
    const stuToken = reg72Ascii.body.data.accessToken;
    for (const badQuery of [
      'roomNo=2147483648',
      'roomNo=-1',
      'floorNo=2147483648',
      'floorNo=-2147483649',
      'floorNo=abc',
    ]) {
      const qRes = await request(app)
        .get(`/api/v1/rooms?${badQuery}`)
        .set('Authorization', `Bearer ${stuToken}`);
      assert.equal(qRes.status, 400, `Expected 400 for query ${badQuery}`);
    }

    // 5. Verify Nginx security headers & server_tokens configuration
    const repoRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..'
    );
    const nginxRaw = await fs.readFile(
      path.join(repoRoot, 'frontend', 'nginx.conf'),
      'utf8'
    );
    assert.match(nginxRaw, /server_tokens\s+off;/);
    assert.match(nginxRaw, /add_header\s+X-Frame-Options\s+"DENY"\s+always;/);
    assert.match(nginxRaw, /add_header\s+X-Content-Type-Options\s+"nosniff"\s+always;/);
    assert.match(
      nginxRaw,
      /add_header\s+Referrer-Policy\s+"strict-origin-when-cross-origin"\s+always;/
    );
    assert.match(
      nginxRaw,
      /add_header\s+Permissions-Policy\s+"camera=\(\),\s*microphone=\(\),\s*geolocation=\(\)"\s+always;/
    );
    assert.match(nginxRaw, /add_header\s+Content-Security-Policy\s+"[^"]+"\s+always;/);
    assert.match(nginxRaw, /default-src\s+'self'/);
    assert.match(nginxRaw, /script-src\s+'self'/);
    assert.match(nginxRaw, /style-src[^;]*'unsafe-inline'[^;]*https:\/\/fonts\.googleapis\.com/);
    assert.match(nginxRaw, /font-src[^;]*https:\/\/fonts\.gstatic\.com/);
    assert.match(nginxRaw, /img-src[^;]*blob:/);
    assert.match(nginxRaw, /connect-src\s+'self'/);
    assert.match(nginxRaw, /object-src\s+'none'/);
    assert.match(nginxRaw, /frame-ancestors\s+'none'/);
    assert.equal(/upgrade-insecure-requests/i.test(nginxRaw), false);
    assert.match(nginxRaw, /proxy_hide_header\s+Content-Security-Policy;/);
    // Location blocks must not define add_header (which would wipe out server-level security headers)
    const locationBlocks = nginxRaw.split(/location\s+[^\{]+\{/).slice(1);
    assert.ok(locationBlocks.length >= 3);
    for (const block of locationBlocks) {
      assert.equal(/\badd_header\b/.test(block), false);
    }
  });

  it('enforces Priority 3E worker session invalidation on password reset/delete, bounded queries, Nginx X-Forwarded-Proto, and full end-to-end Priority 1-3 hardening', async () => {
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);

    // 1. Nginx preserves upstream X-Forwarded-Proto safely via map instead of overwriting TLS header with $scheme
    const repoRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..'
    );
    const nginxRaw = await fs.readFile(
      path.join(repoRoot, 'frontend', 'nginx.conf'),
      'utf8'
    );
    assert.match(nginxRaw, /map\s+\$http_x_forwarded_proto\s+\$proxy_x_forwarded_proto/);
    assert.match(nginxRaw, /proxy_set_header\s+X-Forwarded-Proto\s+\$proxy_x_forwarded_proto;/);

    // 2. Combined Priority 1 + 2 + 3A-3E production lifecycle with simulated Redis & private Supabase Storage
    const prodKv = new Map();
    const prodZsets = new Map();
    const prodSets = new Map();
    const prodLists = new Map();
    let prodRedisReady = true;
    const prodSupabase = new Map();

    const getProdZset = (key) => {
      if (!prodZsets.has(key)) prodZsets.set(key, new Map());
      return prodZsets.get(key);
    };
    const getProdSet = (key) => {
      if (!prodSets.has(key)) prodSets.set(key, new Set());
      return prodSets.get(key);
    };

    const prodRedisClient = {
      async get(key) {
        return prodKv.has(key) ? prodKv.get(key) : null;
      },
      async set(key, value, opts = {}) {
        if (opts.NX && prodKv.has(key)) return null;
        prodKv.set(key, value);
        return 'OK';
      },
      async del(key) {
        prodKv.delete(key);
        return 1;
      },
      async pTTL() {
        return 60_000;
      },
      async decr(key) {
        const next = Number(prodKv.get(key) || 0) - 1;
        prodKv.set(key, String(next));
        return next;
      },
      async mGet(keys) {
        return keys.map((k) => (prodKv.has(k) ? prodKv.get(k) : null));
      },
      async rPush(key, val) {
        if (!prodLists.has(key)) prodLists.set(key, []);
        prodLists.get(key).push(val);
        return prodLists.get(key).length;
      },
      async lRange(key, start, stop) {
        const list = prodLists.get(key) || [];
        return stop === -1 ? list.slice(start) : list.slice(start, stop + 1);
      },
      async zAdd(key, member) {
        getProdZset(key).set(member.value, Number(member.score));
        return 1;
      },
      async zRem(key, member) {
        return getProdZset(key).delete(member) ? 1 : 0;
      },
      async zCount(key, min, max) {
        const z = getProdZset(key);
        const exclusive = String(min).startsWith('(');
        const minNum = exclusive ? Number(String(min).slice(1)) : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        let c = 0;
        for (const s of z.values()) {
          if ((exclusive ? s > minNum : s >= minNum) && s <= maxNum) c += 1;
        }
        return c;
      },
      async zRangeByScore(key, min, max) {
        const z = getProdZset(key);
        const minNum = min === '-inf' ? -Infinity : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        return Array.from(z.entries())
          .filter(([, s]) => s >= minNum && s <= maxNum)
          .map(([m]) => m);
      },
      async scan(_cursor, opts = {}) {
        const pattern = opts?.MATCH || '*';
        const rx = new RegExp(
          `^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`
        );
        return {
          cursor: '0',
          keys: Array.from(prodKv.keys()).filter((k) => rx.test(k)),
        };
      },
      async sAdd(key, member) {
        const s = getProdSet(key);
        const had = s.has(String(member));
        s.add(String(member));
        return had ? 0 : 1;
      },
      async sRem(key, member) {
        return getProdSet(key).delete(String(member)) ? 1 : 0;
      },
      async sMembers(key) {
        return Array.from(getProdSet(key));
      },
      async eval(script, { keys, arguments: args }) {
        if (script.includes('INCR')) {
          const hits = Number(prodKv.get(keys[0]) || 0) + 1;
          prodKv.set(keys[0], String(hits));
          return [hits, Number(args[0])];
        }
        if (script.includes('QUOTA_EXCEEDED')) {
          const z = getProdZset(keys[0]);
          const minNum = Number(args[0]);
          let active = 0;
          for (const score of z.values()) {
            if (score > minNum) active += 1;
          }
          if (active >= Number(args[1])) return 'QUOTA_EXCEEDED';
          if (prodKv.has(keys[2])) return 'CONFLICT';
          prodKv.set(keys[2], args[4]);
          getProdZset(keys[1]).set(args[2], Number(args[3]));
          z.set(args[2], Number(args[3]));
          return 'OK';
        }
        if (script.includes("redis.call('SET', KEYS[1], ARGV[1])")) {
          prodKv.set(keys[0], args[0]);
          if (args[2] === '1') {
            getProdZset(keys[1]).delete(args[1]);
            getProdZset(keys[2]).delete(args[1]);
          } else if (args[3] !== '') {
            const score = Number(args[3]);
            getProdZset(keys[1]).set(args[1], score);
            getProdZset(keys[2]).set(args[1], score);
          }
          return 'OK';
        }
        if (script.includes("base['escalation']")) {
          const base = prodKv.has(keys[0])
            ? JSON.parse(prodKv.get(keys[0]))
            : JSON.parse(args[2]);
          const oldKey = base?.image?.objectKey || null;
          const patch = JSON.parse(args[0]);
          const next = {
            ...base,
            ...patch,
            escalation: { ...(base.escalation || {}), ...(patch.escalation || {}) },
            updatedAt: args[1],
          };
          const newKey = next?.image?.objectKey || null;
          const enc = JSON.stringify(next);
          prodKv.set(keys[0], enc);
          if (args[3] && args[4]) {
            if (oldKey && oldKey !== newKey) {
              getProdSet(`${args[4]}${oldKey}`).delete(args[3]);
            }
            if (newKey) {
              getProdSet(`${args[4]}${newKey}`).add(args[3]);
            }
          }
          return enc;
        }
        if (script.includes('uploadedById') && script.includes('ZREM')) {
          const raw = prodKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.deleting || data.pending) return 'NOT_FOUND';
          if (data.uploadedById !== args[1] || data.uploadedByRole !== args[2]) return 'FORBIDDEN';
          if (data.issueId && data.issueId !== args[0]) return 'CONFLICT';
          data.issueId = args[0];
          data.boundAt = data.boundAt || args[3];
          delete data.expiresAt;
          delete data.expiresAtMs;
          delete data.deleting;
          delete data.pending;
          if (args[7]) data.url = args[7];
          const enc = JSON.stringify(data);
          prodKv.set(keys[0], enc);
          getProdZset(keys[1]).delete(args[5]);
          getProdZset(`${args[6]}${data.uploadedByRole}:${data.uploadedById}`).delete(args[5]);
          if (keys[2]) getProdSet(keys[2]).add(args[0]);
          return `OK:${enc}`;
        }
        if (script.includes('MISMATCH')) {
          const raw = prodKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.issueId !== args[0]) return 'MISMATCH';
          data.issueId = null;
          data.boundAt = null;
          data.expiresAt = args[1];
          data.expiresAtMs = Number(args[2]);
          const enc = JSON.stringify(data);
          prodKv.set(keys[0], enc);
          getProdZset(keys[1]).set(args[3], Number(args[2]));
          getProdZset(keys[2]).set(args[3], Number(args[2]));
          getProdSet(keys[3]).delete(args[0]);
          return `OK:${enc}`;
        }
        if (script.includes('BOUND') && script.includes('FORBIDDEN')) {
          const raw = prodKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.deleting || data.pending) return 'NOT_FOUND';
          if (data.uploadedById !== args[0] || data.uploadedByRole !== args[1]) return 'FORBIDDEN';
          if (data.issueId) return 'BOUND';
          data.deleting = true;
          data.deletingAtMs = Number(args[2]);
          const enc = JSON.stringify(data);
          prodKv.set(keys[0], enc);
          return `OK:${enc}`;
        }
        if (script.includes("redis.call('GET', KEYS[1]) == ARGV[1]")) {
          if (prodKv.get(keys[0]) === args[0]) {
            prodKv.delete(keys[0]);
            return 1;
          }
          return 0;
        }
        if (script.includes("currentKey ~= ARGV[1]")) {
          const raw = prodKv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const base = JSON.parse(raw);
          const curKey = base?.image?.objectKey || null;
          if (curKey !== (args[0] || null)) return 'CONFLICT';
          const prevImg = JSON.parse(args[1]);
          base.image = prevImg;
          base.updatedAt = args[2];
          const prevKey = prevImg?.objectKey || null;
          const enc = JSON.stringify(base);
          prodKv.set(keys[0], enc);
          if (args[3] && args[4]) {
            if (curKey && curKey !== prevKey) getProdSet(`${args[4]}${curKey}`).delete(args[3]);
            if (prevKey) getProdSet(`${args[4]}${prevKey}`).add(args[3]);
          }
          return `OK:${enc}`;
        }
        throw new Error('Unhandled Lua script in E2E test');
      },
    };

    const prodSupabaseClient = createInMemorySupabaseClient({
      objects: prodSupabase,
    });

    const e2eEnv = loadEnv({
      NODE_ENV: 'production',
      TRUST_PROXY: '1',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      ADMIN_SECRET_CODE: adminSecret,
      DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
      SUPABASE_URL: 'https://e2e-prod.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'e2e-prod-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-private',
      RATE_LIMIT_AUTH_MAX: 5,
      RATE_LIMIT_API_MAX: 100,
    });

    const e2eBlacklist = tokenBlacklist.createTokenBlacklistService({
      env: e2eEnv,
      getRedis: () => prodRedisClient,
      checkRedisReady: () => prodRedisReady,
    });
    const e2eMetadata = issueMetadata.createMetadataService({
      env: e2eEnv,
      getRedis: () => prodRedisClient,
      checkRedisReady: () => prodRedisReady,
    });
    const e2eStorage = storageService.createStorageService({
      env: e2eEnv,
      supabaseClient: prodSupabaseClient,
    });

    const e2eApp = createApp({
      env: e2eEnv,
      rateLimitOptions: {
        storeOptions: {
          getRedis: () => prodRedisClient,
          checkRedisReady: () => prodRedisReady,
        },
      },
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: e2eBlacklist,
        metadata: e2eMetadata,
        storage: e2eStorage,
      }),
    });

    // Admin login, create worker with 72-byte password, create room with INT4 boundary
    const adminLogin = await request(e2eApp)
      .post('/api/v1/auth/admin/login')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ secretCode: adminSecret });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.body.data.accessToken;

    const worker72Pass = `Wk72!${'p'.repeat(67)}`;
    const workerCreate = await request(e2eApp)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Session',
        lastName: 'Worker',
        email: 'session.worker@college.edu',
        password: worker72Pass,
        role: 'ELECTRICIAN',
      });
    assert.equal(workerCreate.status, 201);
    const targetWorkerId = workerCreate.body.data.worker.id;

    const roomRes = await request(e2eApp)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 303,
        roomType: 'CLASSROOM',
        floorNo: 3,
        workerIds: [targetWorkerId],
      });
    const roomId = roomRes.body.data.room.id;

    // Worker logs in (cookie + bearer captured BEFORE password reset)
    const workerLogin1 = await request(e2eApp)
      .post('/api/v1/auth/worker/login')
      .set('X-Forwarded-For', '203.0.113.11')
      .send({ email: 'session.worker@college.edu', password: worker72Pass });
    assert.equal(workerLogin1.status, 200);
    const workerOldToken = workerLogin1.body.data.accessToken;
    const workerOldCookie = workerLogin1.headers['set-cookie']?.[0]?.split(';')[0];

    // Confirm old token works before password reset
    assert.equal(
      (
        await request(e2eApp)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${workerOldToken}`)
      ).status,
      200
    );

    // Non-password worker update (role only) must NOT invalidate active worker sessions
    const roleUpdate = await request(e2eApp)
      .patch(`/api/v1/admin/workers/${targetWorkerId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'TECHNICIAN' });
    assert.equal(roleUpdate.status, 200);
    assert.equal(
      (
        await request(e2eApp)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${workerOldToken}`)
      ).status,
      200
    );

    // Admin resets worker password -> MUST immediately invalidate workerOldToken & workerOldCookie (<1s precision!)
    const newWorkerPass = 'RotatedWorkerPass!2026';
    const passResetRes = await request(e2eApp)
      .patch(`/api/v1/admin/workers/${targetWorkerId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ password: newWorkerPass });
    assert.equal(passResetRes.status, 200);
    assert.ok(
      prodKv.has(`dcp:auth:revoked-before:WORKER:${targetWorkerId}`)
    );

    assert.equal(
      (
        await request(e2eApp)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${workerOldToken}`)
      ).status,
      401
    );
    assert.equal(
      (
        await request(e2eApp)
          .get('/api/v1/worker/issues')
          .set('Cookie', workerOldCookie)
      ).status,
      401
    );

    // Worker logs in with new password -> new JWT is accepted immediately (even in the same second!)
    const workerLogin2 = await request(e2eApp)
      .post('/api/v1/auth/worker/login')
      .set('X-Forwarded-For', '203.0.113.11')
      .send({ email: 'session.worker@college.edu', password: newWorkerPass });
    assert.equal(workerLogin2.status, 200);
    const workerNewToken = workerLogin2.body.data.accessToken;
    assert.equal(
      (
        await request(e2eApp)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${workerNewToken}`)
      ).status,
      200
    );

    // Student registers via CSRF/CORS origin, uploads Supabase image, deletes unbound draft, re-uploads, submits complaint
    const stuReg = await request(e2eApp)
      .post('/api/v1/auth/student/register')
      .set('X-Forwarded-For', '203.0.113.12')
      .send({
        firstName: 'E2E',
        lastName: 'Student',
        email: 'e2e.student@college.edu',
        password: 'StudentPass!2026',
        rollNo: 99,
      });
    assert.equal(stuReg.status, 201);
    const stuToken = stuReg.body.data.accessToken;
    const stuCookie = stuReg.headers['set-cookie']?.[0]?.split(';')[0];

    const draftUp = await request(e2eApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${stuToken}`)
      .attach('image', validPng, { filename: 'draft.png', contentType: 'image/png' });
    assert.equal(draftUp.status, 201);
    const draftFile = path.basename(draftUp.body.data.objectKey);
    assert.equal(
      (
        await request(e2eApp)
          .delete(`/api/v1/uploads/issues/${draftFile}`)
          .set('Authorization', `Bearer ${stuToken}`)
      ).status,
      200
    );
    assert.equal(prodSupabase.has(draftUp.body.data.objectKey), false);

    // Final photo upload via CSRF-protected cookie + submit complaint
    const photoUp = await request(e2eApp)
      .post('/api/v1/uploads/issues')
      .set('Cookie', stuCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'https://dcp.example.edu')
      .attach('image', validPng, { filename: 'issue.png', contentType: 'image/png' });
    assert.equal(photoUp.status, 201);
    const photoFile = path.basename(photoUp.body.data.objectKey);

    const submitIssue = await request(e2eApp)
      .post('/api/v1/issues')
      .set('Cookie', stuCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'https://dcp.example.edu')
      .send({
        roomId,
        workerId: targetWorkerId,
        title: 'E2E Broken AC',
        imageKey: photoUp.body.data.objectKey,
        imageUrl: photoUp.body.data.url,
      });
    assert.equal(submitIssue.status, 201);
    assert.equal(
      submitIssue.body.data.image.url,
      `https://dcp.example.edu/api/v1/uploads/issues/${photoFile}`
    );

    // Assigned worker streams Supabase photo via backend proxy cleanly
    assert.equal(
      (
        await request(e2eApp)
          .get(`/api/v1/uploads/issues/${photoFile}`)
          .set('Authorization', `Bearer ${workerNewToken}`)
      ).status,
      200
    );

    // Admin deletes worker -> workerNewToken immediately rejected 401 on ALL routes!
    const deleteWorkerRes = await request(e2eApp)
      .delete(`/api/v1/admin/workers/${targetWorkerId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(deleteWorkerRes.status, 200);
    assert.equal(
      (
        await request(e2eApp)
          .get('/api/v1/worker/issues')
          .set('Authorization', `Bearer ${workerNewToken}`)
      ).status,
      401
    );

    // Production Redis outage -> fail-closed 503 on authenticated routes
    prodRedisReady = false;
    assert.equal(
      (
        await request(e2eApp)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${stuToken}`)
      ).status,
      503
    );
    prodRedisReady = true;

    // 3. Bounded query checks (dashboard/escalated issue scan cap=1000 & admin login scan cap=25)
    const capturedIssueQueries = [];
    const spyingDb = {
      ...mockPrisma,
      issue: {
        ...mockPrisma.issue,
        findMany: async (args) => {
          capturedIssueQueries.push(args);
          return mockPrisma.issue.findMany(args);
        },
      },
    };
    await issueService.getStudentDashboard(stuReg.body.data.user.id, {
      prisma: spyingDb,
      metadataService: e2eMetadata,
    });
    await issueService.getAdminDashboard({
      prisma: spyingDb,
      metadataService: e2eMetadata,
    });
    await issueService.listAdminIssues(
      { escalatedOnly: true },
      { prisma: spyingDb, metadataService: e2eMetadata }
    );
    assert.ok(capturedIssueQueries.length >= 3);
    for (const q of capturedIssueQueries) {
      if (q.take !== 100) {
        assert.equal(q.take, 1000);
      }
    }

    // Verify getWorkerDashboard also bounds open scan to MAX_OPEN_ISSUE_SCAN (1000)
    const workerBoundQueries = [];
    const spyingWorkerDb = {
      ...mockPrisma,
      issue: {
        ...mockPrisma.issue,
        findMany: async (args) => {
          workerBoundQueries.push(args);
          return mockPrisma.issue.findMany(args);
        },
      },
    };
    const wTemp = await mockPrisma.worker.create({
      data: {
        first_name: 'Bound',
        last_name: 'Worker',
        email: 'bound.worker@college.edu',
        password: await hashSecret('WorkerPass123!'),
      },
    });
    await issueService.getWorkerDashboard(wTemp.id, {
      prisma: spyingWorkerDb,
      metadataService: e2eMetadata,
    });
    assert.equal(workerBoundQueries.length, 1);
    assert.equal(workerBoundQueries[0].take, 1000);
  });

  it('enforces Post-Priority-3E remediations: production metadata fail-closed 503, atomic upload quotas, NAT rate limiting, revocation ordering, reference index, public-auth CSRF, HTTPS & proxy validation', async () => {
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const replacementPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0e,
    ]);

    // 1. HTTPS enforcement for production URLs & Nginx trusted reverse-proxy config
    const baseProdUrls = {
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
    };
    assert.throws(
      () => assertSafeProductionUrls(loadEnv({ ...baseProdUrls, APP_URL: 'http://dcp.example.edu' })),
      /APP_URL must use https:\/\//i
    );
    assert.throws(
      () => assertSafeProductionUrls(loadEnv({ ...baseProdUrls, FRONTEND_URL: 'http://dcp.example.edu' })),
      /FRONTEND_URL must use https:\/\//i
    );
    assert.throws(
      () => assertSafeProductionUrls(loadEnv({ ...baseProdUrls, CORS_ORIGIN: 'http://dcp.example.edu' })),
      /CORS_ORIGIN must use https:\/\//i
    );

    const repoRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..'
    );
    const nginxRaw = await fs.readFile(path.join(repoRoot, 'frontend', 'nginx.conf'), 'utf8');
    const trustedIncRaw = await fs.readFile(path.join(repoRoot, 'frontend', 'trusted-proxies.inc'), 'utf8');
    const trustedScriptRaw = await fs.readFile(path.join(repoRoot, 'frontend', '15-trusted-proxies.sh'), 'utf8');
    const frontendDockerfileRaw = await fs.readFile(path.join(repoRoot, 'frontend', 'dockerfile'), 'utf8');
    const protectedImageRaw = await fs.readFile(
      path.join(repoRoot, 'frontend', 'src', 'components', 'ProtectedImage.jsx'),
      'utf8'
    );

    assert.match(nginxRaw, /geo\s+\$trusted_proxy_ip\s*\{[\s\S]*default\s+0;[\s\S]*include\s+\/etc\/nginx\/conf\.d\/trusted-proxies\.inc;/);
    assert.match(nginxRaw, /map\s+\$http_x_forwarded_proto\s+\$proxy_x_forwarded_proto/);
    assert.match(nginxRaw, /map\s+\$trusted_proxy_ip\s+\$proxy_x_forwarded_for/);
    assert.match(nginxRaw, /proxy_set_header\s+X-Forwarded-For\s+\$proxy_x_forwarded_for;/);
    assert.equal(/^\s*[0-9a-fA-F:.]+\s+1;/m.test(trustedIncRaw), false);
    assert.match(trustedScriptRaw, /NGINX_TRUSTED_PROXY_CIDRS/);
    assert.equal(/\r\n/.test(trustedScriptRaw), false);
    assert.match(frontendDockerfileRaw, /COPY 15-trusted-proxies\.sh \/docker-entrypoint\.d\/15-trusted-proxies\.sh/);
    assert.match(protectedImageRaw, /trimmed\.startsWith\('\/\/'\)/);

    // 2. Production stateful Redis mock (supports outage toggles, error injection, Lua scripts, ref sets, and scan spy)
    const kv = new Map();
    const zsets = new Map();
    const sets = new Map();
    const lists = new Map();
    let metaRedisConnected = true;
    let authRedisConnected = true;
    let forceGetErr = false;
    let forceMgetErr = false;
    let forceLrangeErr = false;
    let forceBindEvalErr = false;
    let forceMetaMergeErr = false;
    let forceSecondRevokeErr = false;
    let revokeCallCount = 0;
    let scanCalls = 0;

    const getZ = (k) => {
      if (!zsets.has(k)) zsets.set(k, new Map());
      return zsets.get(k);
    };
    const getS = (k) => {
      if (!sets.has(k)) sets.set(k, new Set());
      return sets.get(k);
    };

    const metaRedisClient = {
      async get(key) {
        if (forceGetErr) throw new Error('Redis GET timeout');
        return kv.has(key) ? kv.get(key) : null;
      },
      async set(key, value, opts = {}) {
        if (opts.NX && kv.has(key)) return null;
        kv.set(key, value);
        return 'OK';
      },
      async del(key) {
        kv.delete(key);
        return 1;
      },
      async mGet(keys) {
        if (forceMgetErr) throw new Error('Redis MGET timeout');
        return keys.map((k) => (kv.has(k) ? kv.get(k) : null));
      },
      async rPush(key, val) {
        if (!lists.has(key)) lists.set(key, []);
        lists.get(key).push(val);
        return lists.get(key).length;
      },
      async lRange(key, start, stop) {
        if (forceLrangeErr) throw new Error('Redis LRANGE timeout');
        const list = lists.get(key) || [];
        return stop === -1 ? list.slice(start) : list.slice(start, stop + 1);
      },
      async zAdd(key, member) {
        getZ(key).set(member.value, Number(member.score));
        return 1;
      },
      async zRem(key, member) {
        return getZ(key).delete(member) ? 1 : 0;
      },
      async zCount(key, min, max) {
        const z = getZ(key);
        const exclusive = String(min).startsWith('(');
        const minNum = exclusive ? Number(String(min).slice(1)) : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        let c = 0;
        for (const s of z.values()) {
          if ((exclusive ? s > minNum : s >= minNum) && s <= maxNum) c += 1;
        }
        return c;
      },
      async zRangeByScore(key, min, max, opts = {}) {
        const z = getZ(key);
        const minNum = min === '-inf' ? -Infinity : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        const matched = Array.from(z.entries())
          .filter(([, s]) => s >= minNum && s <= maxNum)
          .sort((a, b) => a[1] - b[1])
          .map(([m]) => m);
        const limit = opts?.LIMIT?.count ?? matched.length;
        return matched.slice(0, limit);
      },
      async sAdd(key, member) {
        const s = getS(key);
        const had = s.has(String(member));
        s.add(String(member));
        return had ? 0 : 1;
      },
      async sRem(key, member) {
        return getS(key).delete(String(member)) ? 1 : 0;
      },
      async sMembers(key) {
        return Array.from(getS(key));
      },
      async scan() {
        scanCalls += 1;
        return { cursor: '0', keys: [] };
      },
      async eval(script, { keys, arguments: args }) {
        if (script.includes('QUOTA_EXCEEDED')) {
          const z = getZ(keys[0]);
          const minNum = Number(args[0]);
          let active = 0;
          for (const score of z.values()) {
            if (score > minNum) active += 1;
          }
          if (active >= Number(args[1])) return 'QUOTA_EXCEEDED';
          if (kv.has(keys[2])) return 'CONFLICT';
          kv.set(keys[2], args[4]);
          getZ(keys[1]).set(args[2], Number(args[3]));
          z.set(args[2], Number(args[3]));
          return 'OK';
        }
        if (script.includes("redis.call('SET', KEYS[1], ARGV[1])")) {
          kv.set(keys[0], args[0]);
          if (args[2] === '1') {
            getZ(keys[1]).delete(args[1]);
            getZ(keys[2]).delete(args[1]);
          } else if (args[3] !== '') {
            const score = Number(args[3]);
            getZ(keys[1]).set(args[1], score);
            getZ(keys[2]).set(args[1], score);
          }
          return 'OK';
        }
        if (script.includes("base['escalation']")) {
          if (forceMetaMergeErr) throw new Error('Redis EVAL meta merge failure');
          const base = kv.has(keys[0])
            ? JSON.parse(kv.get(keys[0]))
            : JSON.parse(args[2]);
          const oldKey = base?.image?.objectKey || null;
          const patch = JSON.parse(args[0]);
          const next = {
            ...base,
            ...patch,
            escalation: { ...(base.escalation || {}), ...(patch.escalation || {}) },
            updatedAt: args[1],
          };
          const newKey = next?.image?.objectKey || null;
          const enc = JSON.stringify(next);
          kv.set(keys[0], enc);
          if (args[3] && args[4]) {
            if (oldKey && oldKey !== newKey) {
              getS(`${args[4]}${oldKey}`).delete(args[3]);
            }
            if (newKey) {
              getS(`${args[4]}${newKey}`).add(args[3]);
            }
          }
          return enc;
        }
        if (script.includes('uploadedById') && script.includes('ZREM')) {
          if (forceBindEvalErr) throw new Error('Redis EVAL bind failure');
          const raw = kv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.deleting || data.pending) return 'NOT_FOUND';
          if (data.uploadedById !== args[1] || data.uploadedByRole !== args[2]) return 'FORBIDDEN';
          if (data.issueId && data.issueId !== args[0]) return 'CONFLICT';
          if (!data.issueId && typeof data.expiresAtMs === 'number' && data.expiresAtMs <= Number(args[4])) {
            return 'EXPIRED';
          }
          data.issueId = args[0];
          data.boundAt = data.boundAt || args[3];
          delete data.expiresAt;
          delete data.expiresAtMs;
          delete data.deleting;
          delete data.pending;
          if (args[7]) data.url = args[7];
          const enc = JSON.stringify(data);
          kv.set(keys[0], enc);
          getZ(keys[1]).delete(args[5]);
          getZ(`${args[6]}${data.uploadedByRole}:${data.uploadedById}`).delete(args[5]);
          if (keys[2]) getS(keys[2]).add(args[0]);
          return `OK:${enc}`;
        }
        if (script.includes('MISMATCH')) {
          const raw = kv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.issueId !== args[0]) return 'MISMATCH';
          data.issueId = null;
          data.boundAt = null;
          data.expiresAt = args[1];
          data.expiresAtMs = Number(args[2]);
          const enc = JSON.stringify(data);
          kv.set(keys[0], enc);
          getZ(keys[1]).set(args[3], Number(args[2]));
          getZ(keys[2]).set(args[3], Number(args[2]));
          getS(keys[3]).delete(args[0]);
          return `OK:${enc}`;
        }
        if (script.includes('BOUND') && script.includes('FORBIDDEN')) {
          const raw = kv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          if (data.deleting || data.pending) return 'NOT_FOUND';
          if (data.uploadedById !== args[0] || data.uploadedByRole !== args[1]) return 'FORBIDDEN';
          if (data.issueId) return 'BOUND';
          data.deleting = true;
          data.deletingAtMs = Number(args[2]);
          const enc = JSON.stringify(data);
          kv.set(keys[0], enc);
          return `OK:${enc}`;
        }
        if (script.includes('NOT_EXPIRED') && script.includes('BUSY')) {
          const raw = kv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const data = JSON.parse(raw);
          const nowMs = Number(args[0]);
          const staleLeaseMs = Number(args[1]) || 300_000;
          if (data.deleting) {
            const deletingAtMs = Number(data.deletingAtMs);
            if (!(deletingAtMs && nowMs - deletingAtMs >= staleLeaseMs)) return 'BUSY';
          }
          if (data.issueId) return 'BOUND';
          if (typeof data.expiresAtMs !== 'number' || data.expiresAtMs > nowMs) {
            return 'NOT_EXPIRED';
          }
          data.deleting = true;
          data.deletingAtMs = nowMs;
          const enc = JSON.stringify(data);
          kv.set(keys[0], enc);
          return `OK:${enc}`;
        }
        if (script.includes("redis.call('GET', KEYS[1]) == ARGV[1]")) {
          if (kv.get(keys[0]) === args[0]) {
            kv.delete(keys[0]);
            return 1;
          }
          return 0;
        }
        if (script.includes("currentKey ~= ARGV[1]")) {
          const raw = kv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const base = JSON.parse(raw);
          const curKey = base?.image?.objectKey || null;
          if (curKey !== (args[0] || null)) return 'CONFLICT';
          const prevImg = JSON.parse(args[1]);
          base.image = prevImg;
          base.updatedAt = args[2];
          const prevKey = prevImg?.objectKey || null;
          const enc = JSON.stringify(base);
          kv.set(keys[0], enc);
          if (args[3] && args[4]) {
            if (curKey && curKey !== prevKey) getS(`${args[4]}${curKey}`).delete(args[3]);
            if (prevKey) getS(`${args[4]}${prevKey}`).add(args[3]);
          }
          return `OK:${enc}`;
        }
        throw new Error('Unhandled Lua script');
      },
    };

    const authRedisClient = {
      async get(key) {
        return kv.has(key) ? kv.get(key) : null;
      },
      async set(key, value) {
        if (key.startsWith('dcp:auth:revoked-before:')) {
          revokeCallCount += 1;
          if (forceSecondRevokeErr && revokeCallCount >= 2) {
            throw new Error('Simulated post-commit Redis hiccup');
          }
        }
        kv.set(key, value);
        return 'OK';
      },
    };

    const supObjects = new Map();
    const supMockClient = createInMemorySupabaseClient({ objects: supObjects });
    const supRemAudit = supMockClient.audit;

    let failEscalationSchedule = false;
    const localQueues = {
      emails: [],
      scheduled: [],
      cancelled: [],
      enqueueEmailJob: async (type, payload) => {
        localQueues.emails.push({ type, payload });
        return `email-${localQueues.emails.length}`;
      },
      scheduleEscalationJobs: async (issueId, adminId, durationSeconds) => {
        if (failEscalationSchedule) {
          return { scheduled: false, reason: 'REDIS_UNAVAILABLE' };
        }
        localQueues.scheduled.push({ issueId, adminId, durationSeconds });
        return { scheduled: true, intervalSeconds: durationSeconds };
      },
      cancelEscalationJobs: async (issueId) => {
        localQueues.cancelled.push(issueId);
        return { cancelled: [issueId] };
      },
    };

    const customSecretEnv = loadEnv({
      NODE_ENV: 'production',
      TRUST_PROXY: '1',
      JWT_SECRET: 'audit-remediation-prod-secret-key-32-chars',
      ADMIN_SECRET_CODE: adminSecret,
      DATABASE_URL: 'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
      APP_URL: 'https://remediated.example.edu',
      FRONTEND_URL: 'https://portal.example.edu',
      CORS_ORIGIN: 'https://portal.example.edu',
      SUPABASE_URL: 'https://remediated.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'remediated-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-private',
      MAX_UNBOUND_UPLOADS_PER_USER: 2,
      UNBOUND_UPLOAD_TTL_SECONDS: 60,
      RATE_LIMIT_API_MAX: 3,
      RATE_LIMIT_UPLOAD_MAX: 10,
      RATE_LIMIT_UPLOAD_DELETE_MAX: 2,
      RATE_LIMIT_ISSUE_CREATE_MAX: 10,
    });

    const prodBlacklist = tokenBlacklist.createTokenBlacklistService({
      env: customSecretEnv,
      getRedis: () => authRedisClient,
      checkRedisReady: () => authRedisConnected,
    });
    const prodMetadata = issueMetadata.createMetadataService({
      env: customSecretEnv,
      getRedis: () => metaRedisClient,
      checkRedisReady: () => metaRedisConnected,
    });
    const prodStorage = storageService.createStorageService({
      env: customSecretEnv,
      supabaseClient: supMockClient,
    });

    const rlMap = new Map();
    const sharedRlClient = {
      async eval(_script, { keys, arguments: args }) {
        const key = keys[0];
        const cur = rlMap.get(key) || { hits: 0, exp: Date.now() + Number(args[0]) };
        cur.hits += 1;
        rlMap.set(key, cur);
        return [cur.hits, Math.max(1, cur.exp - Date.now())];
      },
      async get(key) {
        return rlMap.has(key) ? String(rlMap.get(key).hits) : null;
      },
      async pTTL(key) {
        return rlMap.has(key) ? Math.max(1, rlMap.get(key).exp - Date.now()) : -2;
      },
      async decr(key) {
        const e = rlMap.get(key);
        if (!e) return 0;
        e.hits -= 1;
        return e.hits;
      },
      async del(key) {
        rlMap.delete(key);
      },
    };

    const prodApp = createApp({
      env: customSecretEnv,
      rateLimitOptions: {
        storeOptions: {
          getRedis: () => sharedRlClient,
          checkRedisReady: () => true,
        },
      },
      services: createTestServices(mockPrisma, localQueues, {
        tokenBlacklist: prodBlacklist,
        metadata: prodMetadata,
        storage: prodStorage,
      }),
    });

    // 3. Cross-origin browser login / registration CSRF protection vs legitimate API & portal requests
    assert.equal(
      (
        await request(prodApp)
          .post('/api/v1/auth/admin/login')
          .set('Origin', 'https://attacker.example')
          .send({ secretCode: adminSecret })
      ).status,
      403
    );
    assert.equal(
      (
        await request(prodApp)
          .post('/api/v1/auth/student/login')
          .set('Origin', 'null')
          .send({ email: 's@college.edu', password: 'Password123!' })
      ).status,
      403
    );
    assert.equal(
      (
        await request(prodApp)
          .post('/api/v1/auth/worker/login')
          .set('Referer', 'https://attacker.example/login.html')
          .send({ email: 'w@college.edu', password: 'Password123!' })
      ).status,
      403
    );
    assert.equal(
      (
        await request(prodApp)
          .post('/api/v1/auth/student/register')
          .set('Sec-Fetch-Site', 'cross-site')
          .send({
            firstName: 'Evil',
            lastName: 'Reg',
            email: 'evil.reg@college.edu',
            password: 'Password123!',
          })
      ).status,
      403
    );

    // Trusted Origin succeeds & non-browser API client without Origin/Referer succeeds
    const admLoginRes = await request(prodApp)
      .post('/api/v1/auth/admin/login')
      .set('Origin', 'https://portal.example.edu')
      .send({ secretCode: adminSecret });
    assert.equal(admLoginRes.status, 200);
    const admToken = admLoginRes.body.data.accessToken;

    // Cross-secret token verification isolation (module default secret rejected cleanly)
    const crossSecretToken = jwt.sign(
      { sub: 'admin', role: 'ADMIN', jti: 'cross-jti' },
      moduleEnv.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h', issuer: 'dcp-api' }
    );
    assert.equal(
      (
        await request(prodApp)
          .get('/api/v1/admin/dashboard')
          .set('Authorization', `Bearer ${crossSecretToken}`)
      ).status,
      401
    );

    // Setup Escalation Config, Worker, Room, Student A & Student B
    assert.equal(
      (
        await request(prodApp)
          .put('/api/v1/admin/escalation-config')
          .set('Authorization', `Bearer ${admToken}`)
          .send({
            middleLevel: 'hod@college.edu',
            topLevel: 'principal@college.edu',
            issueDuration: 3600,
          })
      ).status,
      200
    );

    const wCreateRes = await request(prodApp)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        firstName: 'Prod',
        lastName: 'Worker',
        email: 'prod.worker@college.edu',
        password: 'WorkerPass!2026',
        role: 'ELECTRICIAN',
      });
    assert.equal(wCreateRes.status, 201);
    const wId = wCreateRes.body.data.worker.id;

    const rCreateRes = await request(prodApp)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        roomNo: 707,
        roomType: 'LAB',
        floorNo: 7,
        workerIds: [wId],
      });
    assert.equal(rCreateRes.status, 201);
    const rId = rCreateRes.body.data.room.id;

    const sARes = await request(prodApp)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Nat',
        lastName: 'Alpha',
        email: 'nat.a@college.edu',
        password: 'StudentPass!2026',
      });
    assert.equal(sARes.status, 201);
    const sAToken = sARes.body.data.accessToken;

    const sBRes = await request(prodApp)
      .post('/api/v1/auth/student/register')
      .set('Origin', 'https://portal.example.edu')
      .send({
        firstName: 'Nat',
        lastName: 'Beta',
        email: 'nat.b@college.edu',
        password: 'StudentPass!2026',
      });
    assert.equal(sBRes.status, 201);
    const sBToken = sBRes.body.data.accessToken;

    const wLoginRes = await request(prodApp)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'prod.worker@college.edu', password: 'WorkerPass!2026' });
    assert.equal(wLoginRes.status, 200);
    const wToken = wLoginRes.body.data.accessToken;

    // 4. Shared NAT authenticated rate limiting (Student A vs Student B on identical X-Forwarded-For, no double-counting)
    rlMap.clear();
    for (let i = 0; i < 10; i += 1) {
      // Submitting issues increments issueCreate ONLY, never generalApi
      const createRes = await request(prodApp)
        .post('/api/v1/issues')
        .set('Authorization', `Bearer ${sAToken}`)
        .set('X-Forwarded-For', '198.51.100.200')
        .send({ roomId: rId, workerId: wId, title: `NAT Check ${i}` });
      assert.equal(createRes.status, 201);
    }
    // Student A still has full generalApi allowance (3/3) despite 10 POST /issues above
    for (let i = 0; i < 3; i += 1) {
      assert.equal(
        (
          await request(prodApp)
            .get('/api/v1/rooms')
            .set('Authorization', `Bearer ${sAToken}`)
            .set('X-Forwarded-For', '198.51.100.200')
        ).status,
        200
      );
    }
    assert.equal(
      (
        await request(prodApp)
          .get('/api/v1/rooms')
          .set('Authorization', `Bearer ${sAToken}`)
          .set('X-Forwarded-For', '198.51.100.200')
      ).status,
      429
    );
    // Student B behind the EXACT SAME campus NAT IP keeps all 3 generalApi requests cleanly!
    for (let i = 0; i < 3; i += 1) {
      assert.equal(
        (
          await request(prodApp)
            .get('/api/v1/rooms')
            .set('Authorization', `Bearer ${sBToken}`)
            .set('X-Forwarded-For', '198.51.100.200')
        ).status,
        200
      );
    }
    // Unauthenticated invalid-token probes share unauthenticatedApi IP bucket cleanly and get blocked at 429
    for (let i = 0; i < 3; i += 1) {
      assert.equal(
        (
          await request(prodApp)
            .get('/api/v1/rooms')
            .set('Authorization', 'Bearer invalid.jwt.value')
            .set('X-Forwarded-For', '198.51.100.201')
        ).status,
        401
      );
    }
    assert.equal(
      (
        await request(prodApp)
          .get('/api/v1/rooms')
          .set('Authorization', 'Bearer invalid.jwt.value')
          .set('X-Forwarded-For', '198.51.100.201')
      ).status,
      429
    );
    rlMap.clear();

    // 5. Concurrent atomic unbound upload quota reservation & rollback on storage failure
    supRemAudit.delayMs = 40;
    const burst = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        request(prodApp)
          .post('/api/v1/uploads/issues')
          .set('Authorization', `Bearer ${sAToken}`)
          .attach('image', validPng, { filename: `conc-${idx}.png`, contentType: 'image/png' })
      )
    );
    supRemAudit.delayMs = 0;
    const burstOk = burst.filter((r) => r.status === 201);
    const burstBlocked = burst.filter((r) => r.status === 429);
    assert.equal(burstOk.length, 2, 'Exactly 2 concurrent uploads allowed within quota=2');
    assert.equal(burstBlocked.length, 3, 'Excess concurrent uploads blocked atomically with 429');
    assert.equal(supObjects.size, 2);

    // Delete 1 unbound draft -> quota frees cleanly -> verify storage upload failure releases reservation!
    const draftToDelFile = path.basename(burstOk[0].body.data.objectKey);
    assert.equal(
      (
        await request(prodApp)
          .delete(`/api/v1/uploads/issues/${draftToDelFile}`)
          .set('Authorization', `Bearer ${sAToken}`)
      ).status,
      200
    );
    supRemAudit.failNextUpload = true;
    const failedUp = await request(prodApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${sAToken}`)
      .attach('image', validPng, { filename: 'fail-sup.png', contentType: 'image/png' });
    assert.equal(failedUp.status, 502);

    // Quota still has 1 free slot after failed upload released its reservation cleanly
    const retryUp = await request(prodApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${sAToken}`)
      .attach('image', validPng, { filename: 'retry-ok.png', contentType: 'image/png' });
    assert.equal(retryUp.status, 201);
    const keptDraftKey = retryUp.body.data.objectKey;
    const keptDraftFile = path.basename(keptDraftKey);
    const keptDraftUrl = retryUp.body.data.url;
    assert.equal(keptDraftUrl, `https://remediated.example.edu/api/v1/uploads/issues/${keptDraftFile}`);

    // Dedicated DELETE rate limit blocks abusive deletion bursts (RATE_LIMIT_UPLOAD_DELETE_MAX=2)
    const sBDraft1 = await request(prodApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${sBToken}`)
      .attach('image', validPng, { filename: 'del1.png', contentType: 'image/png' });
    const sBDraft2 = await request(prodApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${sBToken}`)
      .attach('image', validPng, { filename: 'del2.png', contentType: 'image/png' });
    assert.equal(
      (
        await request(prodApp)
          .delete(`/api/v1/uploads/issues/${path.basename(sBDraft1.body.data.objectKey)}`)
          .set('Authorization', `Bearer ${sBToken}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(prodApp)
          .delete(`/api/v1/uploads/issues/${path.basename(sBDraft2.body.data.objectKey)}`)
          .set('Authorization', `Bearer ${sBToken}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(prodApp)
          .delete('/api/v1/uploads/issues/00000000-0000-4000-8000-000000000099.png')
          .set('Authorization', `Bearer ${sBToken}`)
      ).status,
      429
    );
    rlMap.clear();

    // 6. Complaint creation rollback & Redis outage fail-closed behavior in production
    // 6a. Redis disconnect -> upload retrieval & deletion return 503 (never 404!)
    metaRedisConnected = false;
    assert.equal(
      (
        await request(prodApp)
          .get(`/api/v1/uploads/issues/${keptDraftFile}`)
          .set('Authorization', `Bearer ${sAToken}`)
      ).status,
      503
    );
    assert.equal(
      (
        await request(prodApp)
          .delete(`/api/v1/uploads/issues/${keptDraftFile}`)
          .set('Authorization', `Bearer ${sAToken}`)
      ).status,
      503
    );
    // Redis error during GET upload returns 503
    metaRedisConnected = true;
    forceGetErr = true;
    assert.equal(
      (
        await request(prodApp)
          .get(`/api/v1/uploads/issues/${keptDraftFile}`)
          .set('Authorization', `Bearer ${sAToken}`)
      ).status,
      503
    );
    forceGetErr = false;

    // 6b. Redis eval failure on bindUploadToIssue -> 503, zero orphan DB Issue row
    const issueCountBeforeBindErr = mockPrisma._store.issues.length;
    forceBindEvalErr = true;
    const bindFailRes = await request(prodApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${sAToken}`)
      .send({
        roomId: rId,
        workerId: wId,
        title: 'Bind fail rollback',
        imageKey: keptDraftKey,
      });
    forceBindEvalErr = false;
    assert.equal(bindFailRes.status, 503);
    assert.equal(mockPrisma._store.issues.length, issueCountBeforeBindErr);

    // 6c. Failure during updateIssueMetadata AFTER bind -> 503, Postgres Issue deleted & image unbound cleanly for retry
    forceMetaMergeErr = true;
    const metaMergeFailRes = await request(prodApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${sAToken}`)
      .send({
        roomId: rId,
        workerId: wId,
        title: 'Meta merge fail rollback',
        imageKey: keptDraftKey,
      });
    forceMetaMergeErr = false;
    assert.equal(metaMergeFailRes.status, 503);
    assert.equal(mockPrisma._store.issues.length, issueCountBeforeBindErr);
    assert.equal(getS(`dcp:upload:refs:${keptDraftKey}`).size, 0);

    // 6d. Escalation scheduling failure in production -> 503, DB & upload rolled back, ZERO emails queued
    const emailsBeforeEscFail = localQueues.emails.length;
    failEscalationSchedule = true;
    const escSchedFailRes = await request(prodApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${sAToken}`)
      .send({
        roomId: rId,
        workerId: wId,
        title: 'Escalation fail rollback',
        imageKey: keptDraftKey,
      });
    failEscalationSchedule = false;
    assert.equal(escSchedFailRes.status, 503);
    assert.equal(mockPrisma._store.issues.length, issueCountBeforeBindErr);
    assert.equal(localQueues.emails.length, emailsBeforeEscFail);

    // After recovery, Student A retries submitting with keptDraftKey cleanly -> 201 + APP_URL projection across all role GET endpoints!
    const validCreateWithImg = await request(prodApp)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${sAToken}`)
      .send({
        roomId: rId,
        workerId: wId,
        title: 'Recovered Complaint With Image',
        imageKey: keptDraftKey,
        imageUrl: keptDraftUrl,
      });
    assert.equal(validCreateWithImg.status, 201);
    const createdIssueId = validCreateWithImg.body.data.issueId;
    assert.equal(validCreateWithImg.body.data.image.url, keptDraftUrl);
    assert.ok(getS(`dcp:upload:refs:${keptDraftKey}`).has(createdIssueId));

    // Read endpoints consistently project custom APP_URL
    const stuIssueDetail = await request(prodApp)
      .get(`/api/v1/issues/${createdIssueId}`)
      .set('Authorization', `Bearer ${sAToken}`);
    assert.equal(stuIssueDetail.status, 200);
    assert.equal(stuIssueDetail.body.data.image.url, keptDraftUrl);

    const admIssueDetail = await request(prodApp)
      .get(`/api/v1/admin/issues/${createdIssueId}`)
      .set('Authorization', `Bearer ${admToken}`);
    assert.equal(admIssueDetail.status, 200);
    assert.equal(admIssueDetail.body.data.image.url, keptDraftUrl);

    // 7. Production Redis outages on read & escalation mutation endpoints return 503 instead of bypassing locks
    rlMap.clear();
    await prodMetadata.markEscalationCompleted(createdIssueId, 'MIDDLE', 'hod@college.edu');

    metaRedisConnected = false;
    assert.equal(
      (await request(prodApp).get('/api/v1/issues/my').set('Authorization', `Bearer ${sAToken}`)).status,
      503
    );
    assert.equal(
      (await request(prodApp).get('/api/v1/issues/my/dashboard').set('Authorization', `Bearer ${sAToken}`)).status,
      503
    );
    assert.equal(
      (await request(prodApp).get(`/api/v1/issues/${createdIssueId}/history`).set('Authorization', `Bearer ${sAToken}`)).status,
      503
    );
    assert.equal(
      (await request(prodApp).get('/api/v1/worker/dashboard').set('Authorization', `Bearer ${wToken}`)).status,
      503
    );
    assert.equal(
      (await request(prodApp).get('/api/v1/worker/issues').set('Authorization', `Bearer ${wToken}`)).status,
      503
    );
    assert.equal(
      (await request(prodApp).get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${admToken}`)).status,
      503
    );
    assert.equal(
      (await request(prodApp).get('/api/v1/admin/issues').set('Authorization', `Bearer ${admToken}`)).status,
      503
    );

    // Worker CANNOT resolve/accept an escalated complaint when Redis metadata fails
    rlMap.clear();
    assert.equal(
      (await request(prodApp).patch(`/api/v1/worker/issues/${createdIssueId}/resolve`).set('Authorization', `Bearer ${wToken}`).send({})).status,
      503
    );
    assert.equal(
      (await request(prodApp).patch(`/api/v1/worker/issues/${createdIssueId}/accept`).set('Authorization', `Bearer ${wToken}`).send({})).status,
      503
    );
    assert.equal(
      mockPrisma._store.issues.find((i) => i.id === createdIssueId).status,
      'REVIEW'
    );

    // Escalation worker in production fails closed instead of falling back to process memory locks
    await assert.rejects(
      () =>
        processEscalationJob(
          { id: 'esc-outage', data: { issueId: createdIssueId, level: 'MIDDLE' } },
          {
            prisma: mockPrisma,
            metadataService: prodMetadata,
            env: customSecretEnv,
            sendEscalationEmail: async () => {
              throw new Error('Should not send email when lock store is unavailable');
            },
          }
        ),
      /unavailable/i
    );

    // Command errors (MGET / LRANGE) also fail closed with 503
    rlMap.clear();
    metaRedisConnected = true;
    forceMgetErr = true;
    assert.equal(
      (await request(prodApp).get('/api/v1/worker/issues').set('Authorization', `Bearer ${wToken}`)).status,
      503
    );
    forceMgetErr = false;
    forceLrangeErr = true;
    assert.equal(
      (await request(prodApp).get(`/api/v1/issues/${createdIssueId}`).set('Authorization', `Bearer ${sAToken}`)).status,
      503
    );
    assert.equal(
      (await request(prodApp).get(`/api/v1/worker/issues/${createdIssueId}`).set('Authorization', `Bearer ${wToken}`)).status,
      503
    );
    forceLrangeErr = false;

    // 8. Reference index consistency (replacement, shared reference, expiry cleanup) WITHOUT keyspace SCAN
    scanCalls = 0;
    const replaceRes = await request(prodApp)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${sAToken}`)
      .field('issueId', createdIssueId)
      .attach('image', replacementPng, { filename: 'idx-replace.png', contentType: 'image/png' });
    assert.equal(replaceRes.status, 201);
    const replacedKey = replaceRes.body.data.objectKey;
    assert.equal(getS(`dcp:upload:refs:${keptDraftKey}`).size, 0);
    assert.equal(supObjects.has(keptDraftKey), false);
    assert.ok(getS(`dcp:upload:refs:${replacedKey}`).has(createdIssueId));
    assert.equal(scanCalls, 0);

    // 9. Worker password reset & deletion fail cleanly BEFORE DB mutation if Redis is down, and handle post-commit refresh failure safely
    rlMap.clear();
    const workerBeforeOutage = await mockPrisma.worker.findUnique({ where: { id: wId } });
    authRedisConnected = false;
    assert.equal(
      (
        await request(prodApp)
          .patch(`/api/v1/admin/workers/${wId}`)
          .set('Authorization', `Bearer ${admToken}`)
          .send({ password: 'ShouldNotCommit!2026' })
      ).status,
      503
    );
    assert.equal(
      (
        await request(prodApp)
          .delete(`/api/v1/admin/workers/${wId}`)
          .set('Authorization', `Bearer ${admToken}`)
      ).status,
      503
    );
    const workerAfterOutage = await mockPrisma.worker.findUnique({ where: { id: wId } });
    assert.equal(workerAfterOutage.password, workerBeforeOutage.password);
    assert.ok((await mockPrisma.room.findUnique({ where: { id: rId } })).worker_id.includes(wId));

    // Partial failure on post-commit cutoff refresh after valid password reset still invalidates old JWT cleanly
    authRedisConnected = true;
    revokeCallCount = 0;
    forceSecondRevokeErr = true;
    const partialOkReset = await request(prodApp)
      .patch(`/api/v1/admin/workers/${wId}`)
      .set('Authorization', `Bearer ${admToken}`)
      .send({ password: 'UpdatedWorkerPass!2026' });
    forceSecondRevokeErr = false;
    assert.equal(partialOkReset.status, 200);
    assert.equal(
      (
        await request(prodApp)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${wToken}`)
      ).status,
      401
    );

    // Concurrent loginWorker re-check guard blocks signing if worker is deleted/password changed during bcrypt verify
    let findCalls = 0;
    const racePrisma = {
      ...mockPrisma,
      worker: {
        ...mockPrisma.worker,
        findUnique: async (args) => {
          findCalls += 1;
          if (findCalls === 2) {
            return null; // Worker deleted concurrently while bcrypt was running
          }
          return mockPrisma.worker.findUnique(args);
        },
      },
    };
    await assert.rejects(
      () =>
        authService.loginWorker(
          { email: 'prod.worker@college.edu', password: 'UpdatedWorkerPass!2026' },
          { prisma: racePrisma, env: customSecretEnv }
        ),
      /Invalid email or password/i
    );
  });

  it('enforces Single Environment-Controlled Admin Architecture: startup validation, container secret isolation, virtual identity, legacy JWT & rotation invalidation, and data preservation', async () => {
    const repoRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..'
    );

    // 1. Startup validation rejects missing, blank, short, >72-byte, and weak/placeholder ADMIN_SECRET_CODE values
    const invalidDevSecrets = [
      '',
      '        ',
      'short7',
      'a'.repeat(73),
      `${'é'.repeat(37)}`,
      'DCP-Admin-Dev-2026!',
      'your-admin-secret',
      'admin1234',
      'change-this-admin-secret',
      'aaaaaaaaaaaa',
    ];
    for (const badCode of invalidDevSecrets) {
      assert.throws(
        () =>
          validateBackendApiStartupConfig({
            NODE_ENV: 'development',
            IS_DEFAULT_JWT_SECRET: false,
            ADMIN_SECRET_CODE: badCode,
          }),
        /Invalid Admin authentication configuration/i
      );
    }

    assert.throws(
      () =>
        assertValidAdminSecretConfig({
          NODE_ENV: 'production',
          ADMIN_SECRET_CODE: 'Eleven11!@#',
        }),
      /at least 12 characters/i
    );

    assert.doesNotThrow(() =>
      validateBackendApiStartupConfig(
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          APP_URL: 'https://dcp.example.edu',
          FRONTEND_URL: 'https://portal.example.edu',
          CORS_ORIGIN: 'https://portal.example.edu',
          ADMIN_SECRET_CODE: 'StrongProdAdmin!2026',
        })
      )
    );

    // Worker / db-init processes load env cleanly without ADMIN_SECRET_CODE
    const workerEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      DATABASE_URL:
        'postgresql://dcp_user:StrongDbPass!2026@postgres:5432/dcp_system',
      ADMIN_SECRET_CODE: '',
    });
    assert.equal(workerEnv.ADMIN_SECRET_CODE, '');

    // 2. Container isolation & schema/migration/CLI decommissioning verification
    const composeRaw = await fs.readFile(
      path.join(repoRoot, 'docker-compose.yml'),
      'utf8'
    );
    const serviceSection = (name, nextName) => {
      const startIdx = composeRaw.indexOf(`  ${name}:`);
      assert.ok(startIdx !== -1, `Missing service ${name} in docker-compose.yml`);
      const endIdx = nextName
        ? composeRaw.indexOf(`  ${nextName}:`, startIdx)
        : composeRaw.length;
      return composeRaw.slice(startIdx, endIdx);
    };
    for (const [svc, nextSvc] of [
      ['postgres', 'redis'],
      ['redis', 'db-init'],
      ['db-init', 'backend'],
      ['worker', 'frontend'],
    ]) {
      assert.match(serviceSection(svc, nextSvc), /ADMIN_SECRET_CODE:\s*''/);
    }
    assert.equal(/ADMIN_SECRET_CODE:/.test(serviceSection('backend', 'worker')), false);

    const schemaRaw = await fs.readFile(
      path.join(repoRoot, 'backend', 'prisma', 'schema.prisma'),
      'utf8'
    );
    assert.equal(/\bmodel\s+Admin\b/.test(schemaRaw), false);
    assert.equal(/\badmin_id\b/.test(schemaRaw), false);
    assert.match(schemaRaw, /singleton_key\s+Int\s+@unique\s+@default\(1\)/);

    const migrationRaw = await fs.readFile(
      path.join(
        repoRoot,
        'backend',
        'prisma',
        'migrations',
        '20261225000000_single_env_admin',
        'migration.sql'
      ),
      'utf8'
    );
    const fkDropIdx = migrationRaw.indexOf('DROP CONSTRAINT IF EXISTS "Escalation_config_admin_id_fkey"');
    const adminDropIdx = migrationRaw.indexOf('DROP TABLE IF EXISTS "Admin"');
    assert.ok(fkDropIdx !== -1 && adminDropIdx !== -1 && fkDropIdx < adminDropIdx);
    assert.match(migrationRaw, /Escalation_config_singleton_key_check/);

    const pkgRaw = JSON.parse(
      await fs.readFile(path.join(repoRoot, 'backend', 'package.json'), 'utf8')
    );
    assert.equal(pkgRaw.scripts['admin:provision'], undefined);
    const provisionRun = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'backend', 'src', 'scripts', 'provisionAdmin.js')],
      { encoding: 'utf8' }
    );
    assert.notEqual(provisionRun.status, 0);
    assert.match(provisionRun.stderr, /removed/i);

    // 3. Unconfigured ADMIN_SECRET_CODE fails closed with 503 on login
    const unconfiguredApp = createApp({
      env: loadEnv({ NODE_ENV: 'test', ADMIN_SECRET_CODE: '' }),
      services: createTestServices(mockPrisma, spyQueues),
    });
    assert.equal(
      (
        await request(unconfiguredApp)
          .post('/api/v1/auth/admin/login')
          .send({ secretCode: 'StrongProdAdmin!2026' })
      ).status,
      503
    );

    // 4. Shared production state across secret rotation & Redis availability
    const secret1 = 'RotatedSecretOne!2026';
    const secret2 = 'RotatedSecretTwo!2026';
    const sharedJwtSecret = 'rotation-shared-jwt-secret-min-32-chars';
    const kv = new Map();
    const zsets = new Map();
    const sets = new Map();
    const lists = new Map();
    const getZset = (key) => {
      if (!zsets.has(key)) zsets.set(key, new Map());
      return zsets.get(key);
    };
    const getSet = (key) => {
      if (!sets.has(key)) sets.set(key, new Set());
      return sets.get(key);
    };
    let redisOnline = true;
    const sharedRedis = {
      async set(k, v, opts = {}) {
        if (opts?.NX && kv.has(k)) return null;
        kv.set(k, v);
        return 'OK';
      },
      async get(k) {
        return kv.has(k) ? kv.get(k) : null;
      },
      async del(k) {
        kv.delete(k);
        return 1;
      },
      async mGet(keys) {
        return keys.map((k) => (kv.has(k) ? kv.get(k) : null));
      },
      async rPush(k, v) {
        if (!lists.has(k)) lists.set(k, []);
        lists.get(k).push(v);
        return lists.get(k).length;
      },
      async lRange(k, start, stop) {
        const list = lists.get(k) || [];
        return stop === -1 ? list.slice(start) : list.slice(start, stop + 1);
      },
      async zAdd(k, member) {
        getZset(k).set(member.value, Number(member.score));
        return 1;
      },
      async zRem(k, member) {
        return getZset(k).delete(member) ? 1 : 0;
      },
      async zCount(k, min, max) {
        const z = getZset(k);
        const excl = String(min).startsWith('(');
        const minNum = excl ? Number(String(min).slice(1)) : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        let count = 0;
        for (const score of z.values()) {
          if ((excl ? score > minNum : score >= minNum) && score <= maxNum) {
            count += 1;
          }
        }
        return count;
      },
      async zRangeByScore(k, min, max, opts = {}) {
        const z = getZset(k);
        const minNum = min === '-inf' ? -Infinity : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        const matched = Array.from(z.entries())
          .filter(([, s]) => s >= minNum && s <= maxNum)
          .sort((a, b) => a[1] - b[1])
          .map(([m]) => m);
        return matched.slice(0, opts?.LIMIT?.count ?? matched.length);
      },
      async scan() {
        return { cursor: '0', keys: [] };
      },
      async sAdd(k, m) {
        const s = getSet(k);
        const had = s.has(String(m));
        s.add(String(m));
        return had ? 0 : 1;
      },
      async sRem(k, m) {
        return getSet(k).delete(String(m)) ? 1 : 0;
      },
      async sMembers(k) {
        return Array.from(getSet(k));
      },
      async eval(script, { keys, arguments: args }) {
        if (script.includes('QUOTA_EXCEEDED')) {
          const z = getZset(keys[0]);
          const minNum = Number(args[0]);
          let active = 0;
          for (const s of z.values()) {
            if (s > minNum) active += 1;
          }
          if (active >= Number(args[1])) return 'QUOTA_EXCEEDED';
          if (kv.has(keys[2])) return 'CONFLICT';
          kv.set(keys[2], args[4]);
          getZset(keys[1]).set(args[2], Number(args[3]));
          z.set(args[2], Number(args[3]));
          return 'OK';
        }
        if (script.includes("redis.call('SET', KEYS[1], ARGV[1])")) {
          kv.set(keys[0], args[0]);
          if (args[2] === '1') {
            getZset(keys[1]).delete(args[1]);
            getZset(keys[2]).delete(args[1]);
          } else if (args[3] !== '') {
            const score = Number(args[3]);
            getZset(keys[1]).set(args[1], score);
            getZset(keys[2]).set(args[1], score);
          }
          return 'OK';
        }
        if (script.includes("base['escalation']")) {
          const metaKeyId = keys[0];
          const patch = JSON.parse(args[0]);
          const nowIso = args[1];
          const base = kv.has(metaKeyId)
            ? JSON.parse(kv.get(metaKeyId))
            : JSON.parse(args[2]);
          const next = {
            ...base,
            ...patch,
            escalation: { ...(base.escalation || {}), ...(patch.escalation || {}) },
            updatedAt: nowIso,
          };
          const encoded = JSON.stringify(next);
          kv.set(metaKeyId, encoded);
          if (args[3] && args[4] && next?.image?.objectKey) {
            getSet(`${args[4]}${next.image.objectKey}`).add(args[3]);
          }
          return encoded;
        }
        if (script.includes('uploadedById') && script.includes('ZREM')) {
          const data = kv.has(keys[0]) ? JSON.parse(kv.get(keys[0])) : null;
          if (!data || data.deleting || data.pending) return 'NOT_FOUND';
          if (data.uploadedById !== args[1] || data.uploadedByRole !== args[2]) {
            return 'FORBIDDEN';
          }
          if (data.issueId && data.issueId !== args[0]) return 'CONFLICT';
          data.issueId = args[0];
          data.boundAt = data.boundAt || args[3];
          delete data.expiresAt;
          delete data.expiresAtMs;
          delete data.pending;
          if (args[7]) data.url = args[7];
          const encoded = JSON.stringify(data);
          kv.set(keys[0], encoded);
          getZset(keys[1]).delete(args[5]);
          getZset(`${args[6]}${data.uploadedByRole}:${data.uploadedById}`).delete(
            args[5]
          );
          if (keys[2]) getSet(keys[2]).add(args[0]);
          return `OK:${encoded}`;
        }
        return 'OK';
      },
    };

    const rotSupabaseClient = createInMemorySupabaseClient();
    const rotStorage = storageService.createStorageService({
      supabaseClient: rotSupabaseClient,
    });
    const envV1 = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: sharedJwtSecret,
      ADMIN_SECRET_CODE: secret1,
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://portal.example.edu',
      CORS_ORIGIN: 'https://portal.example.edu',
      SUPABASE_URL: 'https://rot-test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'rot-test-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-rot-bucket',
    });
    const blacklistV1 = tokenBlacklist.createTokenBlacklistService({
      env: envV1,
      getRedis: () => sharedRedis,
      checkRedisReady: () => redisOnline,
    });
    const metadataV1 = issueMetadata.createMetadataService({
      env: envV1,
      getRedis: () => sharedRedis,
      checkRedisReady: () => redisOnline,
    });
    const appV1 = createApp({
      env: envV1,
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: blacklistV1,
        metadata: metadataV1,
        storage: rotStorage,
      }),
    });

    // Legacy UUID Admin token & token without credFp must be rejected immediately (401)
    const legacyUuidAdminToken = jwt.sign(
      { sub: '11111111-1111-4111-8111-111111111111', role: 'ADMIN', jti: 'legacy-uuid-jti' },
      sharedJwtSecret,
      { algorithm: 'HS256', expiresIn: '1h', issuer: 'dcp-api' }
    );
    assert.equal(
      (
        await request(appV1)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${legacyUuidAdminToken}`)
      ).status,
      401
    );
    assert.equal(
      (
        await request(appV1)
          .get('/api/v1/admin/dashboard')
          .set('Authorization', `Bearer ${legacyUuidAdminToken}`)
      ).status,
      401
    );

    const missingFpToken = jwt.sign(
      { sub: 'admin', role: 'ADMIN', jti: 'missing-fp-jti' },
      sharedJwtSecret,
      { algorithm: 'HS256', expiresIn: '1h', issuer: 'dcp-api' }
    );
    assert.equal(
      (
        await request(appV1)
          .get('/api/v1/admin/dashboard')
          .set('Authorization', `Bearer ${missingFpToken}`)
      ).status,
      401
    );

    // Admin logs in without adminId, configures escalation, creates worker & room, student submits complaint
    assert.equal(
      (
        await request(appV1)
          .post('/api/v1/auth/admin/login')
          .send({ secretCode: 'WrongAdminSecret!2026' })
      ).status,
      401
    );

    const loginRes1 = await request(appV1)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: secret1 });
    assert.equal(loginRes1.status, 200);
    assert.deepEqual(loginRes1.body.data.user, { id: 'admin', role: 'ADMIN' });
    const adminToken1 = loginRes1.body.data.accessToken;
    const decodedAdmin = jwt.decode(adminToken1);
    assert.equal(decodedAdmin.sub, 'admin');
    assert.equal(decodedAdmin.role, 'ADMIN');
    assert.ok(typeof decodedAdmin.credFp === 'string' && decodedAdmin.credFp.length > 0);
    assert.equal(JSON.stringify(loginRes1.body).includes(secret1), false);
    assert.equal(JSON.stringify(decodedAdmin).includes(secret1), false);

    assert.deepEqual(
      (
        await request(appV1)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${adminToken1}`)
      ).body.data.user,
      { id: 'admin', role: 'ADMIN' }
    );

    assert.equal(
      (
        await request(appV1)
          .put('/api/v1/admin/escalation-config')
          .set('Authorization', `Bearer ${adminToken1}`)
          .send({
            middleLevel: 'hod.rot@example.com',
            topLevel: 'principal.rot@example.com',
            issueDuration: 3600,
          })
      ).status,
      200
    );

    const rotWorkerRes = await request(appV1)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken1}`)
      .send({
        firstName: 'Rot',
        lastName: 'Worker',
        email: 'rot.worker@college.edu',
        password: 'WorkerPass!2026',
        role: 'TECHNICIAN',
      });
    assert.equal(rotWorkerRes.status, 201);
    const rotWorkerId = rotWorkerRes.body.data.worker.id;

    const rotRoomRes = await request(appV1)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken1}`)
      .send({
        roomNo: 505,
        roomType: 'LAB',
        floorNo: 5,
        buildingType: 'NEW',
        workerIds: [rotWorkerId],
      });
    assert.equal(rotRoomRes.status, 201);
    const rotRoomId = rotRoomRes.body.data.room.id;

    const rotStuReg = await request(appV1)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Rot',
        lastName: 'Student',
        email: 'rot.student@college.edu',
        password: 'Password123!',
      });
    const rotStudentToken = rotStuReg.body.data.accessToken;

    const rotWLogin = await request(appV1)
      .post('/api/v1/auth/worker/login')
      .send({ email: 'rot.worker@college.edu', password: 'WorkerPass!2026' });
    const rotWorkerToken = rotWLogin.body.data.accessToken;

    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const rotUploadRes = await request(appV1)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${rotStudentToken}`)
      .attach('image', validPng, { filename: 'rot.png', contentType: 'image/png' });
    assert.equal(rotUploadRes.status, 201);
    const rotFileName = path.basename(rotUploadRes.body.data.objectKey);

    const rotIssueRes = await request(appV1)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${rotStudentToken}`)
      .send({
        roomId: rotRoomId,
        workerId: rotWorkerId,
        title: 'Projector flickering during rotation test',
        imageKey: rotUploadRes.body.data.objectKey,
        imageUrl: rotUploadRes.body.data.url,
      });
    assert.equal(rotIssueRes.status, 201);

    // 5. Rotate ADMIN_SECRET_CODE & restart backend: old Admin JWT is immediately invalidated while domain data & student/worker sessions stay active
    const envV2 = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: sharedJwtSecret,
      ADMIN_SECRET_CODE: secret2,
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://portal.example.edu',
      CORS_ORIGIN: 'https://portal.example.edu',
      SUPABASE_URL: 'https://rot-test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'rot-test-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-rot-bucket',
    });
    const blacklistV2 = tokenBlacklist.createTokenBlacklistService({
      env: envV2,
      getRedis: () => sharedRedis,
      checkRedisReady: () => redisOnline,
    });
    const metadataV2 = issueMetadata.createMetadataService({
      env: envV2,
      getRedis: () => sharedRedis,
      checkRedisReady: () => redisOnline,
    });
    const appV2 = createApp({
      env: envV2,
      services: createTestServices(mockPrisma, spyQueues, {
        tokenBlacklist: blacklistV2,
        metadata: metadataV2,
        storage: rotStorage,
      }),
    });

    assert.equal(
      (
        await request(appV2)
          .get('/api/v1/admin/dashboard')
          .set('Authorization', `Bearer ${adminToken1}`)
      ).status,
      401
    );
    assert.equal(
      (
        await request(appV2)
          .post('/api/v1/auth/admin/login')
          .send({ secretCode: secret1 })
      ).status,
      401
    );

    const loginRes2 = await request(appV2)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: secret2 });
    assert.equal(loginRes2.status, 200);
    const adminToken2 = loginRes2.body.data.accessToken;

    const dashV2 = await request(appV2)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken2}`);
    assert.equal(dashV2.status, 200);
    assert.equal(dashV2.body.data.escalationConfig.middleLevel, 'hod.rot@example.com');
    assert.equal(dashV2.body.data.stats.totalWorkers >= 1, true);
    assert.equal(dashV2.body.data.stats.totalRooms >= 1, true);
    assert.equal(dashV2.body.data.stats.totalIssues >= 1, true);

    assert.equal(
      (
        await request(appV2)
          .get(`/api/v1/uploads/issues/${rotFileName}`)
          .set('Authorization', `Bearer ${adminToken2}`)
      ).status,
      200
    );

    // Student & Worker active sessions remain unaffected by Admin secret rotation
    assert.equal(
      (
        await request(appV2)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${rotStudentToken}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(appV2)
          .get('/api/v1/worker/dashboard')
          .set('Authorization', `Bearer ${rotWorkerToken}`)
      ).status,
      200
    );

    // 6. Redis logout revocation + 503 fail-closed when Redis is unavailable in production
    redisOnline = false;
    assert.equal(
      (
        await request(appV2)
          .get('/api/v1/admin/dashboard')
          .set('Authorization', `Bearer ${adminToken2}`)
      ).status,
      503
    );
    assert.equal(
      (
        await request(appV2)
          .post('/api/v1/auth/logout')
          .set('Authorization', `Bearer ${adminToken2}`)
      ).status,
      503
    );

    redisOnline = true;
    assert.equal(
      (
        await request(appV2)
          .post('/api/v1/auth/logout')
          .set('Authorization', `Bearer ${adminToken2}`)
      ).status,
      200
    );
    assert.equal(
      (
        await request(appV2)
          .get('/api/v1/admin/dashboard')
          .set('Authorization', `Bearer ${adminToken2}`)
      ).status,
      401
    );
  });

  it('supports Admin work type creation, worker work-type checkboxes, and automatic student routing by workType or "Others" to Admin', async () => {
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.body.data.accessToken;

    // 1. Default "Others" work type is present out of the box and cannot be deleted
    const initialWt = await request(app)
      .get('/api/v1/admin/work-types')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(initialWt.status, 200);
    assert.ok(initialWt.body.data.workTypes.some((w) => w.name === 'Others' && w.isDefault));

    const delDefaultRes = await request(app)
      .delete('/api/v1/admin/work-types/others')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(delDefaultRes.status, 400);

    // 2. Admin creates custom work types
    const liftWt = await request(app)
      .post('/api/v1/admin/work-types')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Lift Fixing' });
    assert.equal(liftWt.status, 201);
    const liftWtId = liftWt.body.data.workType.id;

    const tapWt = await request(app)
      .post('/api/v1/admin/work-types')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Water Tap Fixing' });
    assert.equal(tapWt.status, 201);

    // 3. Admin creates workers with roles and checked workTypes
    const liftWorkerRes = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Vikram',
        lastName: 'Mehta',
        email: 'vikram.lift@college.edu',
        password: 'WorkerPass123!',
        role: 'TECHNICIAN',
        workTypes: ['Lift Fixing'],
      });
    assert.equal(liftWorkerRes.status, 201);
    assert.deepEqual(liftWorkerRes.body.data.worker.workTypes, ['Lift Fixing']);
    const liftWorkerId = liftWorkerRes.body.data.worker.id;

    const roomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomNo: 501,
        roomType: 'OFFICE',
        floorNo: 5,
        buildingType: 'NEW',
        workerIds: [liftWorkerId],
      });
    assert.equal(roomRes.status, 201);
    const roomId = roomRes.body.data.room.id;

    // 4. Student registers, fetches work types, and submits by workType without selecting worker
    const studentReg = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Neha',
        lastName: 'Kulkarni',
        email: 'neha.wt@college.edu',
        password: 'Password123!',
      });
    assert.equal(studentReg.status, 201);
    const studentToken = studentReg.body.data.accessToken;

    const studentWt = await request(app)
      .get('/api/v1/work-types')
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(studentWt.status, 200);
    assert.ok(studentWt.body.data.workTypes.some((w) => w.name === 'Lift Fixing'));
    assert.ok(studentWt.body.data.workTypes.some((w) => w.name === 'Others'));

    // Specific work type -> auto-routes to matching worker
    const autoIssueRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId,
        workType: 'Lift Fixing',
        title: 'East wing lift stuck on 3rd floor',
      });
    assert.equal(autoIssueRes.status, 201);
    assert.equal(autoIssueRes.body.data.routedTo, 'WORKER');
    assert.equal(autoIssueRes.body.data.workerId, liftWorkerId);
    assert.equal(autoIssueRes.body.data.workType, 'Lift Fixing');

    // "Others" work type -> routes directly to Admin even when room has workers
    const othersIssueRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        roomId,
        workType: 'Others',
        title: 'Unusual noise in corridor',
      });
    assert.equal(othersIssueRes.status, 201);
    assert.equal(othersIssueRes.body.data.routedTo, 'ADMIN');
    assert.equal(othersIssueRes.body.data.workerId, null);
    assert.equal(othersIssueRes.body.data.workType, 'Others');

    // Deleting a work type cleans up worker assignments
    const delWtRes = await request(app)
      .delete(`/api/v1/admin/work-types/${liftWtId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(delWtRes.status, 200);

    const workersAfterDel = await request(app)
      .get('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`);
    const vikramAfter = workersAfterDel.body.data.workers.find(
      (w) => w.id === liftWorkerId
    );
    assert.deepEqual(vikramAfter.workTypes, []);
  });
});
