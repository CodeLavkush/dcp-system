import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  assertValidSupabaseStorageConfig,
  isPlaceholderSupabaseValue,
  isValidSupabaseBucketName,
  loadEnv,
  validateBackendApiStartupConfig,
} from '../src/config/env.js';
import { uploadIssueImage as uploadIssueImageController } from '../src/controllers/upload.controller.js';
import { formatIssue } from '../src/models/projections.js';
import * as issueMetadata from '../src/services/issueMetadata.service.js';
import * as storageService from '../src/services/storage.service.js';
import * as tokenBlacklist from '../src/services/tokenBlacklist.service.js';
import ApiError from '../src/utils/ApiError.js';
import { runUploadCleanupSweep } from '../src/workers/index.js';
import { createMockPrisma } from './helpers/mockPrisma.js';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_PNG_ALT = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0e,
]);

const UNSET = Symbol('unset');

function createMockSupabaseClient(options = {}) {
  const objects = options.objects || new Map();
  const audit = options.audit || {
    uploads: [],
    downloads: [],
    removes: [],
    exists: [],
    infos: [],
    lists: [],
    failNextUpload: null,
    failNextDownload: null,
    failNextRemove: null,
    failNextExists: null,
    malformedUploadResponse: UNSET,
    malformedDownloadResponse: UNSET,
    malformedRemoveResponse: UNSET,
    forceUnsafeDownloadType: null,
    delayMs: 0,
    downloadAs: 'blob',
    existenceMode: options.existenceMode || 'exists',
  };

  const client = {
    objects,
    audit,
    storage: {
      from(bucketName) {
        const keyFor = (objectKey) => `${bucketName}/${objectKey}`;
        const bucketApi = {
          async upload(objectKey, body, uploadOptions = {}) {
            if (audit.delayMs > 0) {
              await new Promise((r) => setTimeout(r, audit.delayMs));
            }
            audit.uploads.push({ bucketName, objectKey, uploadOptions });
            if (audit.malformedUploadResponse !== UNSET) {
              const malformed = audit.malformedUploadResponse;
              audit.malformedUploadResponse = UNSET;
              return malformed;
            }
            if (audit.failNextUpload) {
              const err = audit.failNextUpload;
              audit.failNextUpload = null;
              return { data: null, error: err };
            }
            objects.set(keyFor(objectKey), {
              buffer: Buffer.from(body),
              contentType: uploadOptions.contentType || 'application/octet-stream',
            });
            return { data: { path: objectKey }, error: null };
          },

          async download(objectKey) {
            audit.downloads.push({ bucketName, objectKey });
            if (audit.malformedDownloadResponse !== UNSET) {
              const malformed = audit.malformedDownloadResponse;
              audit.malformedDownloadResponse = UNSET;
              return malformed;
            }
            if (audit.failNextDownload) {
              const err = audit.failNextDownload;
              audit.failNextDownload = null;
              return { data: null, error: err };
            }
            const item = objects.get(keyFor(objectKey));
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
            const effectiveType =
              audit.forceUnsafeDownloadType || item.contentType;
            audit.forceUnsafeDownloadType = null;

            if (audit.downloadAs === 'buffer') {
              return { data: Buffer.from(item.buffer), error: null };
            }
            if (audit.downloadAs === 'nodeStream') {
              return {
                data: Readable.from([item.buffer]),
                error: null,
              };
            }
            if (audit.downloadAs === 'webStream') {
              const stream = new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array(item.buffer));
                  controller.close();
                },
              });
              return { data: stream, error: null };
            }
            if (audit.downloadAs === 'byteArrayObject') {
              return {
                data: {
                  type: effectiveType,
                  size: item.buffer.length,
                  async transformToByteArray() {
                    return new Uint8Array(item.buffer);
                  },
                },
                error: null,
              };
            }
            return {
              data: new Blob([item.buffer], { type: effectiveType }),
              error: null,
            };
          },

          async remove(objectKeys) {
            audit.removes.push({ bucketName, objectKeys });
            if (audit.malformedRemoveResponse !== UNSET) {
              const malformed = audit.malformedRemoveResponse;
              audit.malformedRemoveResponse = UNSET;
              return malformed;
            }
            if (audit.failNextRemove) {
              const err = audit.failNextRemove;
              audit.failNextRemove = null;
              return { data: null, error: err };
            }
            const deleted = [];
            for (const key of objectKeys) {
              if (objects.delete(keyFor(key))) {
                deleted.push({ name: key });
              }
            }
            return { data: deleted, error: null };
          },
        };

        if (audit.existenceMode === 'exists') {
          bucketApi.exists = async (objectKey) => {
            audit.exists.push({ bucketName, objectKey });
            if (audit.failNextExists) {
              const err = audit.failNextExists;
              audit.failNextExists = null;
              return { data: null, error: err };
            }
            return { data: objects.has(keyFor(objectKey)), error: null };
          };
        }

        if (audit.existenceMode === 'info') {
          bucketApi.info = async (objectKey) => {
            audit.infos.push({ bucketName, objectKey });
            if (audit.failNextExists) {
              const err = audit.failNextExists;
              audit.failNextExists = null;
              return { data: null, error: err };
            }
            const item = objects.get(keyFor(objectKey));
            if (!item) {
              return {
                data: null,
                error: { statusCode: '404', message: 'Object not found' },
              };
            }
            return { data: { id: objectKey, name: objectKey }, error: null };
          };
        }

        if (audit.existenceMode === 'list') {
          bucketApi.list = async (prefix, queryOptions) => {
            audit.lists.push({ bucketName, prefix, queryOptions });
            if (audit.failNextExists) {
              const err = audit.failNextExists;
              audit.failNextExists = null;
              return { data: null, error: err };
            }
            const matches = [];
            const fullPrefix = `${bucketName}/${prefix ? `${prefix}/` : ''}`;
            for (const k of objects.keys()) {
              if (!k.startsWith(fullPrefix)) continue;
              const name = k.slice(fullPrefix.length);
              if (!queryOptions?.search || name.includes(queryOptions.search)) {
                matches.push({ name });
              }
            }
            return { data: matches, error: null };
          };
        }

        return bucketApi;
      },
    },
  };

  return client;
}

function createMemoryRedis() {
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

  return {
    kv,
    zsets,
    sets,
    lists,
    client: {
      async get(key) {
        return kv.has(key) ? kv.get(key) : null;
      },
      async mGet(keys) {
        return keys.map((key) => (kv.has(key) ? kv.get(key) : null));
      },
      async set(key, value, opts = {}) {
        if (opts.NX && kv.has(key)) return null;
        kv.set(key, value);
        return 'OK';
      },
      async del(key) {
        return kv.delete(key) ? 1 : 0;
      },
      async rPush(key, value) {
        if (!lists.has(key)) lists.set(key, []);
        lists.get(key).push(value);
        return lists.get(key).length;
      },
      async lRange(key, start = 0, stop = -1) {
        const list = lists.get(key) || [];
        if (stop === -1) return list.slice(start);
        return list.slice(start, stop + 1);
      },
      async zCount(key, min, max) {
        const z = getZset(key);
        const exclusiveMin = typeof min === 'string' && min.startsWith('(');
        const minNum = exclusiveMin ? Number(min.slice(1)) : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        let count = 0;
        for (const score of z.values()) {
          const okMin = exclusiveMin ? score > minNum : score >= minNum;
          if (okMin && score <= maxNum) count += 1;
        }
        return count;
      },
      async scan() {
        return { cursor: '0', keys: [] };
      },
      async zAdd(key, member) {
        const entries = Array.isArray(member) ? member : [member];
        const z = getZset(key);
        for (const entry of entries) {
          z.set(String(entry.value), Number(entry.score));
        }
        return entries.length;
      },
      async zRem(key, member) {
        return getZset(key).delete(String(member)) ? 1 : 0;
      },
      async zRangeByScore(key, min, max, opts = {}) {
        const z = getZset(key);
        const minNum = min === '-inf' ? -Infinity : Number(min);
        const maxNum = max === '+inf' ? Infinity : Number(max);
        const matched = [];
        for (const [val, score] of z.entries()) {
          if (score >= minNum && score <= maxNum) {
            matched.push({ val, score });
          }
        }
        matched.sort((a, b) => a.score - b.score);
        const limit = opts?.LIMIT?.count ?? matched.length;
        return matched.slice(0, limit).map((item) => item.val);
      },
      async sAdd(key, member) {
        const s = getSet(key);
        const had = s.has(String(member));
        s.add(String(member));
        return had ? 0 : 1;
      },
      async sRem(key, member) {
        return getSet(key).delete(String(member)) ? 1 : 0;
      },
      async sMembers(key) {
        return Array.from(getSet(key));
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
          getZset(keys[1]).set(keys[2], Number(args[3]));
          z.set(keys[2], Number(args[3]));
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
          const oldObjectKey =
            typeof base?.image?.objectKey === 'string' && base.image.objectKey
              ? base.image.objectKey
              : null;
          const next = {
            ...base,
            ...patch,
            escalation: {
              ...(base.escalation || {}),
              ...(patch.escalation || {}),
            },
            updatedAt: nowIso,
          };
          const newObjectKey =
            typeof next?.image?.objectKey === 'string' && next.image.objectKey
              ? next.image.objectKey
              : null;
          const encoded = JSON.stringify(next);
          kv.set(metaKeyId, encoded);
          if (args[3] && args[4]) {
            if (oldObjectKey && oldObjectKey !== newObjectKey) {
              getSet(`${args[4]}${oldObjectKey}`).delete(args[3]);
            }
            if (newObjectKey) {
              getSet(`${args[4]}${newObjectKey}`).add(args[3]);
            }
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
        if (script.includes('MISMATCH')) {
          const data = kv.has(keys[0]) ? JSON.parse(kv.get(keys[0])) : null;
          if (!data) return 'NOT_FOUND';
          if (data.issueId !== args[0]) return 'MISMATCH';
          data.issueId = null;
          data.boundAt = null;
          data.expiresAt = args[1];
          data.expiresAtMs = Number(args[2]);
          const enc = JSON.stringify(data);
          kv.set(keys[0], enc);
          getZset(keys[1]).set(args[3], Number(args[2]));
          if (keys[2]) getZset(keys[2]).set(args[3], Number(args[2]));
          if (keys[3]) getSet(keys[3]).delete(args[0]);
          return `OK:${enc}`;
        }
        if (script.includes('BOUND') && script.includes('FORBIDDEN')) {
          const data = kv.has(keys[0]) ? JSON.parse(kv.get(keys[0])) : null;
          if (!data || data.deleting || data.pending) return 'NOT_FOUND';
          if (data.uploadedById !== args[0] || data.uploadedByRole !== args[1]) {
            return 'FORBIDDEN';
          }
          if (data.issueId) return 'BOUND';
          data.deleting = true;
          data.deletingAtMs = Number(args[2]);
          const encoded = JSON.stringify(data);
          kv.set(keys[0], encoded);
          return `OK:${encoded}`;
        }
        if (script.includes('NOT_EXPIRED') && script.includes('BUSY')) {
          const data = kv.has(keys[0]) ? JSON.parse(kv.get(keys[0])) : null;
          if (!data) return 'NOT_FOUND';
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
          kv.set(keys[0], encoded);
          return `OK:${encoded}`;
        }
        if (script.includes("redis.call('GET', KEYS[1]) == ARGV[1]")) {
          if (kv.get(keys[0]) === args[0]) {
            kv.delete(keys[0]);
            return 1;
          }
          return 0;
        }
        if (script.includes('currentKey ~= ARGV[1]')) {
          const raw = kv.get(keys[0]);
          if (!raw) return 'NOT_FOUND';
          const base = JSON.parse(raw);
          const curKey = base?.image?.objectKey || null;
          if (curKey !== (args[0] || null)) return 'CONFLICT';
          const prevImg = JSON.parse(args[1]);
          base.image = prevImg;
          base.updatedAt = args[2];
          const prevKey = prevImg?.objectKey || null;
          const encoded = JSON.stringify(base);
          kv.set(keys[0], encoded);
          if (args[3] && args[4]) {
            if (curKey && curKey !== prevKey) {
              getSet(`${args[4]}${curKey}`).delete(args[3]);
            }
            if (prevKey) getSet(`${args[4]}${prevKey}`).add(args[3]);
          }
          return `OK:${encoded}`;
        }
        throw new Error('Unhandled Lua script in test');
      },
    },
  };
}

function createTestServices(mockPrisma, metadataService, storageServiceInstance, blacklistService) {
  const spyQueues = {
    emailJobs: [],
    scheduledEscalations: [],
    cancelledEscalations: [],
    enqueueEmailJob: async (type, payload) => {
      spyQueues.emailJobs.push({ type, payload });
      return `email-${spyQueues.emailJobs.length}`;
    },
    scheduleEscalationJobs: async (issueId) => {
      spyQueues.scheduledEscalations.push(issueId);
      return { scheduled: true, intervalSeconds: 300 };
    },
    cancelEscalationJobs: async (issueId) => {
      spyQueues.cancelledEscalations.push(issueId);
      return { cancelled: [issueId] };
    },
  };
  const deps = {
    prisma: mockPrisma,
    metadataService,
    queueService: spyQueues,
    tokenBlacklist: blacklistService,
  };
  return {
    spyQueues,
    services: {
      prisma: mockPrisma,
      metadata: metadataService,
      storage: storageServiceInstance,
      tokenBlacklist: blacklistService,
      healthCheck: async () => ({
        statusCode: 200,
        body: { success: true, data: { status: 'ok' } },
      }),
      auth: {
        registerStudent: async (p, callDeps = {}) =>
          (await import('../src/services/auth.service.js')).registerStudent(p, {
            ...deps,
            ...callDeps,
          }),
        loginStudent: async (p, callDeps = {}) =>
          (await import('../src/services/auth.service.js')).loginStudent(p, {
            ...deps,
            ...callDeps,
          }),
        loginWorker: async (p, callDeps = {}) =>
          (await import('../src/services/auth.service.js')).loginWorker(p, {
            ...deps,
            ...callDeps,
          }),
        loginAdmin: async (p, callDeps = {}) =>
          (await import('../src/services/auth.service.js')).loginAdmin(p, {
            ...deps,
            ...callDeps,
          }),
        logoutSession: async (u, callDeps = {}) =>
          (await import('../src/services/auth.service.js')).logoutSession(u, {
            ...deps,
            ...callDeps,
          }),
        getCurrentUser: async (u, callDeps = {}) =>
          (await import('../src/services/auth.service.js')).getCurrentUser(u, {
            ...deps,
            ...callDeps,
          }),
      },
      issue: {
        createStudentIssue: async (id, p, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).createStudentIssue(id, p, {
            ...deps,
            ...callDeps,
          }),
        listStudentIssues: async (id, q, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).listStudentIssues(id, q, {
            ...deps,
            ...callDeps,
          }),
        getStudentIssueById: async (id, issueId, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).getStudentIssueById(id, issueId, {
            ...deps,
            ...callDeps,
          }),
        deleteStudentIssue: async (id, issueId, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).deleteStudentIssue(id, issueId, {
            ...deps,
            ...callDeps,
          }),
        getWorkerDashboard: async (id, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).getWorkerDashboard(id, {
            ...deps,
            ...callDeps,
          }),
        listWorkerIssues: async (id, q, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).listWorkerIssues(id, q, {
            ...deps,
            ...callDeps,
          }),
        getAdminDashboard: async (callDeps = {}) =>
          (await import('../src/services/issue.service.js')).getAdminDashboard({
            ...deps,
            ...callDeps,
          }),
        listAdminIssues: async (q, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).listAdminIssues(q, {
            ...deps,
            ...callDeps,
          }),
        resolveAdminIssue: async (issueId, p, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).resolveAdminIssue(issueId, p, {
            ...deps,
            ...callDeps,
          }),
        deleteAdminIssue: async (issueId, callDeps = {}) =>
          (await import('../src/services/issue.service.js')).deleteAdminIssue(issueId, {
            ...deps,
            ...callDeps,
          }),
      },
      admin: {
        listAdminWorkers: async (callDeps = {}) =>
          (await import('../src/services/admin.service.js')).listAdminWorkers({
            ...deps,
            ...callDeps,
          }),
        createWorker: async (p, callDeps = {}) =>
          (await import('../src/services/admin.service.js')).createWorker(p, {
            ...deps,
            ...callDeps,
          }),
        updateWorker: async (id, p, callDeps = {}) =>
          (await import('../src/services/admin.service.js')).updateWorker(id, p, {
            ...deps,
            ...callDeps,
          }),
        deleteWorker: async (id, callDeps = {}) =>
          (await import('../src/services/admin.service.js')).deleteWorker(id, {
            ...deps,
            ...callDeps,
          }),
        listAdminRooms: async (callDeps = {}) =>
          (await import('../src/services/admin.service.js')).listAdminRooms({
            ...deps,
            ...callDeps,
          }),
        createRoom: async (p, callDeps = {}) =>
          (await import('../src/services/admin.service.js')).createRoom(p, {
            ...deps,
            ...callDeps,
          }),
        updateRoom: async (id, p, callDeps = {}) =>
          (await import('../src/services/admin.service.js')).updateRoom(id, p, {
            ...deps,
            ...callDeps,
          }),
        deleteRoom: async (id, callDeps = {}) =>
          (await import('../src/services/admin.service.js')).deleteRoom(id, {
            ...deps,
            ...callDeps,
          }),
        setRoomWorkers: async (id, ids, callDeps = {}) =>
          (await import('../src/services/admin.service.js')).setRoomWorkers(id, ids, {
            ...deps,
            ...callDeps,
          }),
        getEscalationConfig: async (callDeps = {}) =>
          (await import('../src/services/admin.service.js')).getEscalationConfig({
            ...deps,
            ...callDeps,
          }),
        upsertEscalationConfig: async (p, callDeps = {}) =>
          (await import('../src/services/admin.service.js')).upsertEscalationConfig(p, {
            ...deps,
            ...callDeps,
          }),
      },
    },
  };
}

describe('Supabase-Only Storage Configuration, Adapter & Legacy Guardrail Tests', () => {
  it('validates Supabase env configuration, ignores leftover legacy R2/driver vars, and rejects partial/placeholder/invalid configs', () => {
    // 1. Unconfigured blank URL + key allowed at import time (HAS_SUPABASE_CONFIG: false)
    const blankEnv = loadEnv({
      NODE_ENV: 'development',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      SUPABASE_STORAGE_BUCKET: '',
    });
    assert.equal(blankEnv.HAS_SUPABASE_CONFIG, false);
    assert.equal(blankEnv.STORAGE_DRIVER, undefined);
    assert.equal(blankEnv.R2_BUCKET_NAME, undefined);

    // 2. Leftover legacy R2 / STORAGE_DRIVER vars in caller environment are ignored harmlessly
    const withLeftoverR2Env = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      ADMIN_SECRET_CODE: 'StrongProdAdmin!2026',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://portal.example.edu',
      CORS_ORIGIN: 'https://portal.example.edu',
      STORAGE_DRIVER: 'r2',
      R2_ACCOUNT_ID: 'legacy-acc',
      R2_BUCKET_NAME: 'legacy-bucket',
      R2_ENDPOINT: 'https://legacy.r2.cloudflarestorage.com',
      R2_ACCESS_KEY_ID: 'legacy-key',
      R2_SECRET_ACCESS_KEY: 'legacy-secret',
      SUPABASE_URL: 'https://demo-proj.supabase.co ',
      SUPABASE_SERVICE_ROLE_KEY: ' sb_secret_real_token_123456 ',
      SUPABASE_STORAGE_BUCKET: 'dcp-issue-images',
    });
    assert.equal(withLeftoverR2Env.HAS_SUPABASE_CONFIG, true);
    assert.equal(withLeftoverR2Env.SUPABASE_URL, 'https://demo-proj.supabase.co');
    assert.equal(
      withLeftoverR2Env.SUPABASE_SERVICE_ROLE_KEY,
      'sb_secret_real_token_123456'
    );
    assert.equal(withLeftoverR2Env.SUPABASE_STORAGE_BUCKET, 'dcp-issue-images');
    assert.equal(withLeftoverR2Env.STORAGE_DRIVER, undefined);
    assert.equal(withLeftoverR2Env.R2_ENDPOINT, undefined);

    // Production API startup validator passes cleanly both with full Supabase config and unconfigured API-only boot
    assert.doesNotThrow(() => validateBackendApiStartupConfig(withLeftoverR2Env));
    assert.doesNotThrow(() =>
      validateBackendApiStartupConfig(
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          ADMIN_SECRET_CODE: 'StrongProdAdmin!2026',
          APP_URL: 'https://dcp.example.edu',
          FRONTEND_URL: 'https://portal.example.edu',
          CORS_ORIGIN: 'https://portal.example.edu',
        })
      )
    );

    // 3. Partial configurations MUST throw on loadEnv()
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          SUPABASE_URL: 'https://demo-proj.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: '',
          SUPABASE_STORAGE_BUCKET: 'dcp-issue-images',
        }),
      /missing: SUPABASE_SERVICE_ROLE_KEY/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          SUPABASE_URL: '',
          SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_real_token',
          SUPABASE_STORAGE_BUCKET: 'dcp-issue-images',
        }),
      /missing: SUPABASE_URL/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          SUPABASE_URL: 'https://demo-proj.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_real_token',
          SUPABASE_STORAGE_BUCKET: '',
        }),
      /missing: SUPABASE_STORAGE_BUCKET/i
    );

    // 4. Placeholder values, malformed URLs, non-HTTPS production URLs, and invalid bucket names MUST fail
    assert.equal(isPlaceholderSupabaseValue('https://YOUR_PROJECT_ID.supabase.co'), true);
    assert.equal(isPlaceholderSupabaseValue('YOUR_SUPABASE_SECRET_KEY'), true);
    assert.equal(isPlaceholderSupabaseValue('https://abcxyz.supabase.co'), false);

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          SUPABASE_URL: 'https://YOUR_PROJECT_ID.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'real-key',
          SUPABASE_STORAGE_BUCKET: 'dcp-issue-images',
        }),
      /placeholder/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          SUPABASE_URL: 'https://abcxyz.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'YOUR_SUPABASE_SECRET_KEY',
          SUPABASE_STORAGE_BUCKET: 'dcp-issue-images',
        }),
      /placeholder/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          SUPABASE_URL: 'not-a-valid-url',
          SUPABASE_SERVICE_ROLE_KEY: 'real-key',
          SUPABASE_STORAGE_BUCKET: 'dcp-issue-images',
        }),
      /valid URL/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          SUPABASE_URL: 'ftp://abcxyz.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'real-key',
          SUPABASE_STORAGE_BUCKET: 'dcp-issue-images',
        }),
      /https:\/\/ or http:\/\//i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          ADMIN_SECRET_CODE: 'StrongProdAdmin!2026',
          APP_URL: 'https://dcp.example.edu',
          FRONTEND_URL: 'https://portal.example.edu',
          CORS_ORIGIN: 'https://portal.example.edu',
          SUPABASE_URL: 'http://abcxyz.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'real-key',
          SUPABASE_STORAGE_BUCKET: 'dcp-issue-images',
        }),
      /https:\/\/ in production/i
    );

    assert.equal(isValidSupabaseBucketName('dcp-issue-images'), true);
    assert.equal(isValidSupabaseBucketName('bucket_v1.0'), true);
    assert.equal(isValidSupabaseBucketName('UppercaseBucket'), false);
    assert.equal(isValidSupabaseBucketName('bad..bucket'), false);
    assert.equal(isValidSupabaseBucketName('-leading-hyphen'), false);

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          SUPABASE_URL: 'https://abcxyz.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'real-key',
          SUPABASE_STORAGE_BUCKET: 'Invalid_Bucket!',
        }),
      /SUPABASE_STORAGE_BUCKET/i
    );

    assert.throws(
      () => assertValidSupabaseStorageConfig({}),
      /missing: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET/i
    );
  });

  it('supports Supabase upload, download normalization, delete, exists/info/list checks, error mapping, and bounded request timeouts', async () => {
    const supEnv = loadEnv({
      NODE_ENV: 'test',
      APP_URL: 'https://portal.example.edu',
      SUPABASE_URL: 'https://unit-test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'unit-test-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-unit-bucket',
    });

    // Unconfigured storage fails safely with HTTP 500
    const unconfiguredStorage = storageService.createStorageService({
      env: loadEnv({ NODE_ENV: 'test' }),
    });
    await assert.rejects(
      () =>
        unconfiguredStorage.uploadIssueImage({
          buffer: VALID_PNG,
          mimetype: 'image/png',
          size: VALID_PNG.length,
        }),
      (err) => err instanceof ApiError && err.statusCode === 500
    );

    const mockClient = createMockSupabaseClient();
    const storage = storageService.createStorageService({
      env: supEnv,
      supabaseClient: mockClient,
    });

    // Upload stores PNG in configured bucket and returns Supabase provider + proxied URL
    const preKey = 'issues/11111111-1111-4111-8111-111111111111.png';
    const up = await storage.uploadIssueImage(
      { buffer: VALID_PNG, mimetype: 'image/png', size: VALID_PNG.length },
      { objectKey: preKey }
    );
    assert.equal(up.objectKey, preKey);
    assert.equal(up.storageProvider, 'supabase');
    assert.equal(
      up.url,
      'https://portal.example.edu/api/v1/uploads/issues/11111111-1111-4111-8111-111111111111.png'
    );
    assert.equal(mockClient.audit.uploads[0].bucketName, 'dcp-unit-bucket');
    assert.equal(mockClient.audit.uploads[0].uploadOptions.upsert, false);

    // Pre-allocated extension mismatch rejected cleanly (400)
    await assert.rejects(
      () =>
        storage.uploadIssueImage(
          { buffer: VALID_PNG, mimetype: 'image/png', size: VALID_PNG.length },
          { objectKey: 'issues/11111111-1111-4111-8111-111111111111.jpg' }
        ),
      (err) => err instanceof ApiError && err.statusCode === 400
    );

    // All Supabase payload types normalize cleanly + unsafe content types fall back safely
    mockClient.audit.forceUnsafeDownloadType = 'text/html';
    const blobAsset = await storage.readIssueImage(preKey);
    assert.deepEqual(blobAsset.buffer, VALID_PNG);
    assert.equal(blobAsset.mimeType, 'image/png');

    for (const mode of ['buffer', 'nodeStream', 'webStream', 'byteArrayObject']) {
      mockClient.audit.downloadAs = mode;
      const asset = await storage.readIssueImage(preKey);
      assert.equal(asset.mimeType, 'image/png');
      assert.ok(asset.buffer || asset.stream);
    }
    mockClient.audit.downloadAs = 'blob';

    // bucket not found / NoSuchBucket is 502 (server misconfig), while object not found is 404
    for (const bucketErr of [
      { statusCode: '404', message: 'Bucket not found' },
      { status: 404, statusCode: '404', code: 'NoSuchBucket', message: 'The specified bucket does not exist' },
    ]) {
      mockClient.audit.failNextDownload = bucketErr;
      await assert.rejects(
        () => storage.readIssueImage(preKey),
        (err) => err instanceof ApiError && err.statusCode === 502
      );
      mockClient.audit.failNextRemove = bucketErr;
      await assert.rejects(
        () => storage.deleteIssueImage(preKey),
        (err) => err instanceof ApiError && err.statusCode === 502
      );
      mockClient.audit.failNextExists = bucketErr;
      await assert.rejects(
        () => storage.issueImageExists(preKey),
        (err) => err instanceof ApiError && err.statusCode === 502
      );
    }
    await assert.rejects(
      () =>
        storage.readIssueImage('issues/99999999-9999-4999-8999-999999999999.png'),
      (err) => err instanceof ApiError && err.statusCode === 404
    );

    // Malformed SDK responses map to 502
    mockClient.audit.malformedUploadResponse = { data: { unexpected: true }, error: null };
    await assert.rejects(
      () =>
        storage.uploadIssueImage({
          buffer: VALID_PNG,
          mimetype: 'image/png',
          size: VALID_PNG.length,
        }),
      (err) => err instanceof ApiError && err.statusCode === 502
    );
    mockClient.audit.malformedRemoveResponse = null;
    await assert.rejects(
      () => storage.deleteIssueImage(preKey),
      (err) => err instanceof ApiError && err.statusCode === 502
    );

    // Existence checks across exists(), info(), and list()
    assert.deepEqual(await storage.issueImageExists(preKey), {
      exists: true,
      objectKey: preKey,
      storageProvider: 'supabase',
    });

    const infoClient = createMockSupabaseClient({
      objects: mockClient.objects,
      existenceMode: 'info',
    });
    const infoStorage = storageService.createStorageService({
      env: supEnv,
      supabaseClient: infoClient,
    });
    assert.equal((await infoStorage.issueImageExists(preKey)).exists, true);
    assert.equal(
      (
        await infoStorage.issueImageExists(
          'issues/99999999-9999-4999-8999-999999999999.png'
        )
      ).exists,
      false
    );

    const listClient = createMockSupabaseClient({
      objects: mockClient.objects,
      existenceMode: 'list',
    });
    const listStorage = storageService.createStorageService({
      env: supEnv,
      supabaseClient: listClient,
    });
    assert.equal((await listStorage.issueImageExists(preKey)).exists, true);

    // Delete removes object + subsequent delete treats already missing cleanly
    assert.deepEqual(await storage.deleteIssueImage(preKey), {
      deleted: true,
      objectKey: preKey,
    });
    assert.deepEqual(await storage.deleteIssueImage(preKey), {
      deleted: true,
      objectKey: preKey,
      alreadyMissing: true,
    });

    // Request timeout wrapper attaches an AbortSignal and aborts hanging SDK requests
    let abortedCalled = false;
    const hangingFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          abortedCalled = true;
          reject(Object.assign(new Error('Aborted due to timeout'), { name: 'AbortError' }));
        });
      });
    const timedStorage = storageService.createStorageService({
      env: supEnv,
      requestTimeoutMs: 40,
      fetch: hangingFetch,
    });
    await assert.rejects(
      () =>
        timedStorage.uploadIssueImage({
          buffer: VALID_PNG,
          mimetype: 'image/png',
          size: VALID_PNG.length,
        }),
      (err) => err instanceof ApiError && err.statusCode === 502
    );
    assert.equal(abortedCalled, true);
  });

  it('handles historical R2 and local upload/complaint metadata safely without calling Supabase', async () => {
    const adminSecret = 'LegacyGuardAdmin!2026';
    const appEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'legacy-guard-test-jwt-secret-32-chars',
      ADMIN_SECRET_CODE: adminSecret,
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
      SUPABASE_URL: 'https://legacy-guard.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'legacy-guard-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-legacy-guard',
      UNBOUND_UPLOAD_TTL_SECONDS: 60,
    });

    const mockPrisma = createMockPrisma();
    const { client: redisClient } = createMemoryRedis();
    const supClient = createMockSupabaseClient();
    const metadataService = issueMetadata.createMetadataService({
      env: appEnv,
      getRedis: () => redisClient,
      checkRedisReady: () => true,
    });
    const storage = storageService.createStorageService({
      env: appEnv,
      supabaseClient: supClient,
    });
    const blacklist = tokenBlacklist.createTokenBlacklistService({
      env: appEnv,
      getRedis: () => redisClient,
      checkRedisReady: () => true,
    });

    const { services } = createTestServices(
      mockPrisma,
      metadataService,
      storage,
      blacklist
    );
    const app = createApp({ env: appEnv, services });

    // Unit-level helper checks
    assert.equal(
      storageService.resolveRecordStorageProvider({ storageProvider: 'R2' }),
      'r2'
    );
    assert.equal(
      storageService.resolveRecordStorageProvider({
        url: 'https://pub-old.r2.dev/issues/test.png',
      }),
      'r2'
    );
    assert.equal(
      storageService.resolveRecordStorageProvider({
        url: 'https://abc.r2.cloudflarestorage.com/issues/test.png',
      }),
      'r2'
    );
    assert.equal(storageService.isLegacyUnsupportedProvider('r2'), true);
    assert.equal(storageService.isLegacyUnsupportedProvider('local'), true);
    assert.equal(storageService.isLegacyUnsupportedProvider('supabase'), false);

    // Direct storage adapter calls against legacy providers MUST skip Supabase completely
    const r2Key = 'issues/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
    const localKey = 'issues/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png';
    const r2File = path.basename(r2Key);
    const localFile = path.basename(localKey);

    await assert.rejects(
      () => storage.readIssueImage(r2Key, { storageProvider: 'r2' }),
      (err) => err instanceof ApiError && err.statusCode === 410
    );
    await assert.rejects(
      () => storage.readIssueImage(localKey, { storageProvider: 'local' }),
      (err) => err instanceof ApiError && err.statusCode === 410
    );
    assert.deepEqual(
      await storage.deleteIssueImage(r2Key, { storageProvider: 'r2' }),
      { deleted: true, objectKey: r2Key, legacySkipped: true }
    );
    assert.deepEqual(
      await storage.issueImageExists(r2Key, { storageProvider: 'r2' }),
      {
        exists: false,
        objectKey: r2Key,
        storageProvider: 'r2',
        legacyUnsupported: true,
      }
    );
    assert.equal(supClient.audit.downloads.length, 0);
    assert.equal(supClient.audit.removes.length, 0);
    assert.equal(supClient.audit.exists.length, 0);

    // Provision admin, room, worker, two students
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    const wRes = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Legacy',
        lastName: 'Worker',
        email: 'legacy.w@college.edu',
        password: 'WorkerPass123!',
        role: 'TECHNICIAN',
      });
    const workerId = wRes.body.data.worker.id;

    const roomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roomNo: 301, roomType: 'CLASSROOM', floorNo: 3, workerIds: [workerId] });
    const roomId = roomRes.body.data.room.id;

    const regA = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Student',
        lastName: 'One',
        email: 'legacy.s1@college.edu',
        password: 'Password123!',
      });
    const studentAToken = regA.body.data.accessToken;
    const studentAId = regA.body.data.user.id;

    const regB = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Student',
        lastName: 'Two',
        email: 'legacy.s2@college.edu',
        password: 'Password123!',
      });
    const studentBToken = regB.body.data.accessToken;

    // Seed bound legacy R2 complaint + unbound legacy R2 & local uploads in Redis
    const boundIssue = await mockPrisma.issue.create({
      data: {
        student_id: studentAId,
        room_id: roomId,
        worker_id: workerId,
        title: 'Historical R2 Issue',
        description: 'Legacy photo uploaded prior to R2 removal',
        status: 'REVIEW',
      },
    });
    await metadataService.updateIssueMetadata(
      boundIssue.id,
      {
        image: {
          objectKey: r2Key,
          url: `https://pub-historical.r2.dev/${r2Key}`,
          mimeType: 'image/png',
          size: 512,
          storageProvider: 'r2',
        },
      },
      { env: appEnv }
    );
    await metadataService.recordUploadMetadata(
      r2Key,
      {
        objectKey: r2Key,
        url: `https://pub-historical.r2.dev/${r2Key}`,
        storageProvider: 'r2',
        uploadedById: studentAId,
        uploadedByRole: 'STUDENT',
        issueId: boundIssue.id,
      },
      { env: appEnv }
    );

    const legacyUnboundUrlOnlyKey = 'issues/cccccccc-cccc-4ccc-8ccc-cccccccccccc.png';
    const legacyUnboundUrlOnlyFile = path.basename(legacyUnboundUrlOnlyKey);
    const urlOnlyExpMs = Date.now() + 60_000;
    // Simulate a legacy Redis record stored before storageProvider defaulted to 'supabase'
    await redisClient.set(
      `dcp:upload:${legacyUnboundUrlOnlyKey}`,
      JSON.stringify({
        objectKey: legacyUnboundUrlOnlyKey,
        fileName: legacyUnboundUrlOnlyFile,
        url: `https://pub-legacy.r2.dev/${legacyUnboundUrlOnlyKey}`,
        storageProvider: '',
        uploadedById: studentAId,
        uploadedByRole: 'STUDENT',
        issueId: null,
        expiresAt: new Date(urlOnlyExpMs).toISOString(),
        expiresAtMs: urlOnlyExpMs,
      })
    );
    await redisClient.zAdd('dcp:uploads:unbound:expires', {
      score: urlOnlyExpMs,
      value: legacyUnboundUrlOnlyKey,
    });
    await redisClient.zAdd(`dcp:uploads:unbound:user:STUDENT:${studentAId}`, {
      score: urlOnlyExpMs,
      value: legacyUnboundUrlOnlyKey,
    });
    await metadataService.recordUploadMetadata(
      localKey,
      {
        objectKey: localKey,
        url: `/api/v1/uploads/issues/${localFile}`,
        storageProvider: 'local',
        uploadedById: studentAId,
        uploadedByRole: 'STUDENT',
        issueId: null,
      },
      { env: appEnv }
    );

    // RBAC runs BEFORE 410 check (401 unauth, 403 unauthorized student, 410 authorized owner/admin)
    assert.equal(
      (await request(app).get(`/api/v1/uploads/issues/${r2File}`)).status,
      401
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${r2File}`)
          .set('Authorization', `Bearer ${studentBToken}`)
      ).status,
      403
    );
    const r2GetOwner = await request(app)
      .get(`/api/v1/uploads/issues/${r2File}`)
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(r2GetOwner.status, 410);
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${legacyUnboundUrlOnlyFile}`)
          .set('Authorization', `Bearer ${studentAToken}`)
      ).status,
      410
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${localFile}`)
          .set('Authorization', `Bearer ${studentAToken}`)
      ).status,
      410
    );
    assert.equal(supClient.audit.downloads.length, 0);

    // Bound historical R2 complaint remains readable & projected cleanly (canonical URL, no raw R2 URL)
    const issueGetRes = await request(app)
      .get(`/api/v1/issues/${boundIssue.id}`)
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(issueGetRes.status, 200);
    assert.equal(
      issueGetRes.body.data.image.url,
      `https://dcp.example.edu/api/v1/uploads/issues/${r2File}`
    );

    // Deleting bound R2 upload returns 409; deleting unbound legacy upload succeeds (200) without touching Supabase
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/uploads/issues/${r2File}`)
          .set('Authorization', `Bearer ${studentAToken}`)
      ).status,
      409
    );
    assert.equal(
      (
        await request(app)
          .delete(`/api/v1/uploads/issues/${legacyUnboundUrlOnlyFile}`)
          .set('Authorization', `Bearer ${studentAToken}`)
      ).status,
      200
    );
    assert.equal(
      await metadataService.getUploadMetadata(legacyUnboundUrlOnlyKey),
      null
    );
    assert.equal(supClient.audit.removes.length, 0);

    // Replacing historical R2 complaint image stores new image in Supabase & cleans legacy R2 metadata cleanly
    const replaceRes = await request(app)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${studentAToken}`)
      .field('issueId', boundIssue.id)
      .attach('image', VALID_PNG, { filename: 'new-sup.png', contentType: 'image/png' });
    assert.equal(replaceRes.status, 201);
    assert.equal(replaceRes.body.data.storageProvider, 'supabase');
    assert.equal(await metadataService.getUploadMetadata(r2Key), null);
    assert.equal(supClient.audit.removes.length, 0);
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/uploads/issues/${path.basename(replaceRes.body.data.objectKey)}`)
          .set('Authorization', `Bearer ${studentAToken}`)
      ).status,
      200
    );

    // Worker expired cleanup sweeps expired legacy 'local' upload on first pass without retries or Supabase remove calls
    const sweepRes = await metadataService.cleanupExpiredUploads({
      storageService: storage,
      env: appEnv,
      nowMs: Date.now() + 120_000,
    });
    assert.equal(sweepRes.deleted, 1);
    assert.equal(sweepRes.skipped, 0);
    assert.equal(await metadataService.getUploadMetadata(localKey), null);
    assert.equal(supClient.audit.removes.length, 0);

    // formatIssue helper still normalizes historical URL without crashing
    const projected = formatIssue(
      boundIssue,
      { image: { objectKey: r2Key, url: `https://pub-old.r2.dev/${r2Key}`, storageProvider: 'r2' } },
      { viewerRole: 'ADMIN', env: appEnv }
    );
    assert.equal(
      projected.image.url,
      `https://dcp.example.edu/api/v1/uploads/issues/${r2File}`
    );
  });

  it('implements safe MEDIUM-1 replacement rollback and bounded cleanup retries on Supabase errors', async () => {
    const appEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'rollback-test-jwt-secret-32-chars-ok',
      ADMIN_SECRET_CODE: 'RollbackAdmin!2026',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
      SUPABASE_URL: 'https://rollback-test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'rollback-test-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-rollback',
      UNBOUND_UPLOAD_TTL_SECONDS: 2,
    });

    const supClient = createMockSupabaseClient();
    const storage = storageService.createStorageService({
      env: appEnv,
      supabaseClient: supClient,
    });

    const prevKey = 'issues/10000000-0000-4000-8000-000000000001.png';
    await storage.uploadIssueImage(
      { buffer: VALID_PNG, mimetype: 'image/png', size: VALID_PNG.length },
      { objectKey: prevKey }
    );
    const prevImageMeta = {
      objectKey: prevKey,
      url: `https://dcp.example.edu/api/v1/uploads/issues/${path.basename(prevKey)}`,
      mimeType: 'image/png',
      size: VALID_PNG.length,
      storageProvider: 'supabase',
    };

    const makeMockReq = (issueId, servicesOverride) => ({
      user: { id: 'student-1', role: 'STUDENT' },
      file: {
        buffer: VALID_PNG_ALT,
        mimetype: 'image/png',
        size: VALID_PNG_ALT.length,
      },
      validated: {
        body: { issueId },
        params: {},
        query: {},
      },
      app: {
        locals: {
          env: appEnv,
          services: servicesOverride,
        },
      },
    });
    const makeMockRes = () => ({
      statusCode: 0,
      payload: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.payload = body;
        return this;
      },
    });

    // Case A: updateIssueMetadata throws -> deletes new Supabase upload & preserves previous image
    let currentIssueImage = prevImageMeta;
    const mockPrismaRollback = {
      issue: {
        findUnique: async () => ({
          id: 'issue-1',
          student_id: 'student-1',
          worker_id: null,
          status: 'REVIEW',
          student_deleted_at: null,
          admin_deleted_at: null,
          deleted_by_student: false,
          deleted_by_worker: false,
          deleted_by_admin: false,
        }),
      },
    };

    const failMetaUpdates = [];
    const { client: redisClient } = createMemoryRedis();
    const baseMeta = issueMetadata.createMetadataService({
      env: appEnv,
      getRedis: () => redisClient,
      checkRedisReady: () => true,
    });
    await baseMeta.updateIssueMetadata('issue-1', { image: prevImageMeta }, { env: appEnv });

    await assert.rejects(
      () =>
        uploadIssueImageController(
          makeMockReq('issue-1', {
            prisma: mockPrismaRollback,
            storage,
            metadata: {
              ...baseMeta,
              updateIssueMetadata: async (_id, patch) => {
                failMetaUpdates.push(patch);
                throw new Error('Metadata write failed');
              },
            },
          }),
          makeMockRes()
        ),
      /Metadata write failed/
    );
    assert.equal(supClient.objects.size, 1);
    assert.ok(supClient.objects.has(`dcp-rollback/${prevKey}`));
    assert.equal(currentIssueImage.objectKey, prevKey);

    // Case B: appendHistoryEvent fails after updateIssueMetadata succeeds -> restores previous metadata & deletes new object
    let historyCalls = 0;
    const restoredMetaService = {
      ...baseMeta,
      updateIssueMetadata: async (id, patch, opts) => {
        currentIssueImage = patch.image;
        return baseMeta.updateIssueMetadata(id, patch, opts);
      },
      restoreIssueImageMetadataIfUnchanged: async (
        id,
        expectedKey,
        prevImg,
        opts
      ) => {
        const res = await baseMeta.restoreIssueImageMetadataIfUnchanged(
          id,
          expectedKey,
          prevImg,
          opts
        );
        if (res.restored) {
          currentIssueImage = res.metadata.image;
        }
        return res;
      },
      appendHistoryEvent: async () => {
        historyCalls += 1;
        throw new Error('History append failed');
      },
    };
    await assert.rejects(
      () =>
        uploadIssueImageController(
          makeMockReq('issue-1', {
            prisma: mockPrismaRollback,
            storage,
            metadata: restoredMetaService,
          }),
          makeMockRes()
        ),
      /History append failed/
    );
    assert.equal(historyCalls, 1);
    assert.equal(currentIssueImage.objectKey, prevKey);
    assert.equal(supClient.objects.size, 1);
    assert.ok(supClient.objects.has(`dcp-rollback/${prevKey}`));

    // Case C: Double failure (appendHistoryEvent AND metadata restore both fail) -> keeps newly uploaded object intact!
    let savedNewKey = null;
    const doubleFailService = {
      ...baseMeta,
      updateIssueMetadata: async (id, patch, opts) => {
        savedNewKey = patch.image.objectKey;
        return baseMeta.updateIssueMetadata(id, patch, opts);
      },
      restoreIssueImageMetadataIfUnchanged: async () => {
        throw new Error('Metadata restore failed');
      },
      appendHistoryEvent: async () => {
        throw new Error('History append crashed');
      },
    };
    await assert.rejects(
      () =>
        uploadIssueImageController(
          makeMockReq('issue-1', {
            prisma: mockPrismaRollback,
            storage,
            metadata: doubleFailService,
          }),
          makeMockRes()
        ),
      /History append crashed/
    );
    assert.ok(savedNewKey);
    assert.ok(
      supClient.objects.has(`dcp-rollback/${savedNewKey}`),
      'Double rollback failure must preserve newly uploaded object in Supabase'
    );

    // Case D: Bounded cleanup retries on Supabase remove() failures -> stops retrying at maxCleanupRetries
    const retryRedis = createMemoryRedis();
    const retryMeta = issueMetadata.createMetadataService({
      env: appEnv,
      getRedis: () => retryRedis.client,
      checkRedisReady: () => true,
    });
    const expiringKey = 'issues/20000000-0000-4000-8000-000000000002.png';
    await storage.uploadIssueImage(
      { buffer: VALID_PNG, mimetype: 'image/png', size: VALID_PNG.length },
      { objectKey: expiringKey }
    );
    await retryMeta.recordUploadMetadata(
      expiringKey,
      {
        objectKey: expiringKey,
        url: `https://dcp.example.edu/api/v1/uploads/issues/${path.basename(expiringKey)}`,
        storageProvider: 'supabase',
        uploadedById: 'student-1',
        uploadedByRole: 'STUDENT',
        issueId: null,
      },
      { env: appEnv }
    );

    let nowCursor = Date.now() + 10_000;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      supClient.audit.failNextRemove = { statusCode: '500', message: 'Transient remove failure' };
      const res = await retryMeta.cleanupExpiredUploads({
        storageService: storage,
        env: appEnv,
        nowMs: nowCursor,
        maxCleanupRetries: 2,
        retryBackoffMs: 1000,
      });
      assert.equal(res.deleted, 0);
      assert.equal(res.skipped, 1);
      nowCursor += 5000;
    }

    const exhaustedMeta = await retryMeta.getUploadMetadata(expiringKey, { env: appEnv });
    assert.equal(exhaustedMeta.cleanupAttempts, 2);
    assert.equal(exhaustedMeta.cleanupExhausted, true);

    // Subsequent sweeps skip permanently without calling Supabase remove()
    const removesBeforeExhaustedSweep = supClient.audit.removes.length;
    const postExhaustedSweep = await retryMeta.cleanupExpiredUploads({
      storageService: storage,
      env: appEnv,
      nowMs: nowCursor + 10_000,
      maxCleanupRetries: 2,
    });
    assert.equal(postExhaustedSweep.deleted, 0);
    assert.equal(supClient.audit.removes.length, removesBeforeExhaustedSweep);
  });

  it('isolates Supabase env vars in Docker Compose non-storage services and safely skips unconfigured worker cleanup sweeps', async () => {
    const backendRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..'
    );
    const repoRoot = path.resolve(backendRoot, '..');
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
    ]) {
      const sec = serviceSection(svc, nextSvc);
      assert.match(sec, /SUPABASE_URL:\s*''/);
      assert.match(sec, /SUPABASE_SERVICE_ROLE_KEY:\s*''/);
      assert.match(sec, /SUPABASE_STORAGE_BUCKET:\s*''/);
    }

    for (const [svc, nextSvc] of [
      ['backend', 'worker'],
      ['worker', 'frontend'],
    ]) {
      const sec = serviceSection(svc, nextSvc);
      assert.match(sec, /\.\/backend\/\.env/);
      assert.equal(/SUPABASE_(?:URL|SERVICE_ROLE_KEY|STORAGE_BUCKET):/.test(sec), false);
    }

    // Reproducing db-init process with Compose-cleared Supabase vars succeeds cleanly in production
    const baseDbInitEnv = {
      ...process.env,
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      POSTGRES_HOST: 'postgres',
      POSTGRES_PORT: '5432',
      POSTGRES_USER: 'dcp_prod',
      POSTGRES_PASSWORD: 'StrongProdDbPass!2026',
      POSTGRES_DB: 'dcp_system',
      DATABASE_URL: '',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
      SEED_ON_EMPTY: 'false',
      ALLOW_PRODUCTION_SEED: 'false',
      DOTENV_CONFIG_PATH: path.join(backendRoot, 'tests', '.nonexistent.env'),
    };

    const clearedSupabaseInit = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import('./src/scripts/initDb.js').then((m)=>console.log(JSON.stringify(m.resolveInitDbConfig(process.env))))",
      ],
      {
        cwd: backendRoot,
        env: {
          ...baseDbInitEnv,
          SUPABASE_URL: '',
          SUPABASE_SERVICE_ROLE_KEY: '',
          SUPABASE_STORAGE_BUCKET: '',
        },
        encoding: 'utf8',
      }
    );
    assert.equal(
      clearedSupabaseInit.status,
      0,
      clearedSupabaseInit.stderr || clearedSupabaseInit.stdout
    );

    // Worker periodic cleanup sweep skips safely without burning retries when Supabase is unconfigured
    const unconfiguredSweep = await runUploadCleanupSweep({
      env: loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'strong-production-secret-32-chars-ok',
        APP_URL: 'https://dcp.example.edu',
        FRONTEND_URL: 'https://dcp.example.edu',
        CORS_ORIGIN: 'https://dcp.example.edu',
      }),
    });
    assert.deepEqual(unconfiguredSweep, {
      deleted: 0,
      skipped: 0,
      abortedReason: 'SUPABASE_NOT_CONFIGURED',
    });
  });

  it('prevents concurrent image replacement races, preserves atomic CAS rollback, self-heals failed rollback deletes, and reclaims crashed worker claims', async () => {
    const adminSecret = 'ConcRaceAdmin!2026';
    const appEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'concurrency-race-test-jwt-secret-32-chars',
      ADMIN_SECRET_CODE: adminSecret,
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://dcp.example.edu',
      CORS_ORIGIN: 'https://dcp.example.edu',
      SUPABASE_URL: 'https://race-test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'race-test-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'dcp-race-bucket',
      UNBOUND_UPLOAD_TTL_SECONDS: 60,
    });

    const mockPrisma = createMockPrisma();
    const { client: redisClient } = createMemoryRedis();
    const supClient = createMockSupabaseClient();
    const metadataService = issueMetadata.createMetadataService({
      env: appEnv,
      getRedis: () => redisClient,
      checkRedisReady: () => true,
    });
    const storage = storageService.createStorageService({
      env: appEnv,
      supabaseClient: supClient,
    });
    const blacklist = tokenBlacklist.createTokenBlacklistService({
      env: appEnv,
      getRedis: () => redisClient,
      checkRedisReady: () => true,
    });

    const { services } = createTestServices(
      mockPrisma,
      metadataService,
      storage,
      blacklist
    );
    const app = createApp({ env: appEnv, services });

    // Setup admin, room, worker, student, and complaint
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ secretCode: adminSecret });
    const adminToken = adminLogin.body.data.accessToken;

    const wRes = await request(app)
      .post('/api/v1/admin/workers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Conc',
        lastName: 'Worker',
        email: 'conc.w@college.edu',
        password: 'WorkerPass123!',
        role: 'TECHNICIAN',
      });
    const workerId = wRes.body.data.worker.id;

    const roomRes = await request(app)
      .post('/api/v1/admin/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roomNo: 404, roomType: 'LAB', floorNo: 4, workerIds: [workerId] });
    const roomId = roomRes.body.data.room.id;

    const regStu = await request(app)
      .post('/api/v1/auth/student/register')
      .send({
        firstName: 'Race',
        lastName: 'Student',
        email: 'race.stu@college.edu',
        password: 'Password123!',
      });
    const stuToken = regStu.body.data.accessToken;

    const issueCreateRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${stuToken}`)
      .send({ roomId, workerId, title: 'Concurrent replacement test' });
    assert.equal(issueCreateRes.status, 201);
    const issueId = issueCreateRes.body.data.issueId;

    // 1. Concurrent replacements for the SAME complaint: 1 succeeds (201), overlapping request fails 409 without duplicate upload
    supClient.audit.delayMs = 50;
    const [repA, repB] = await Promise.all([
      request(app)
        .post('/api/v1/uploads/issues')
        .set('Authorization', `Bearer ${stuToken}`)
        .field('issueId', issueId)
        .attach('image', VALID_PNG, { filename: 'race-a.png', contentType: 'image/png' }),
      request(app)
        .post('/api/v1/uploads/issues')
        .set('Authorization', `Bearer ${stuToken}`)
        .field('issueId', issueId)
        .attach('image', VALID_PNG_ALT, { filename: 'race-b.png', contentType: 'image/png' }),
    ]);
    supClient.audit.delayMs = 0;

    const raceStatuses = [repA.status, repB.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [201, 409]);
    const winnerRes = repA.status === 201 ? repA : repB;
    const winnerKey = winnerRes.body.data.objectKey;
    assert.equal(supClient.objects.size, 1);
    assert.ok(supClient.objects.has(`dcp-race-bucket/${winnerKey}`));

    // Lock is released in finally -> subsequent sequential replacement works cleanly and deletes old image
    const seqReplaceRes = await request(app)
      .post('/api/v1/uploads/issues')
      .set('Authorization', `Bearer ${stuToken}`)
      .field('issueId', issueId)
      .attach('image', VALID_PNG, { filename: 'seq-next.png', contentType: 'image/png' });
    assert.equal(seqReplaceRes.status, 201);
    const seqKey = seqReplaceRes.body.data.objectKey;
    assert.notEqual(seqKey, winnerKey);
    assert.equal(supClient.objects.size, 1);
    assert.ok(supClient.objects.has(`dcp-race-bucket/${seqKey}`));

    // 2. Atomic CAS rollback protection: stale rollback does NOT clobber newer image, and null->first attachment rollback clears refs
    const firstIssue = await mockPrisma.issue.create({
      data: {
        student_id: regStu.body.data.user.id,
        room_id: roomId,
        worker_id: workerId,
        title: 'First attachment rollback',
        status: 'REVIEW',
      },
    });
    await metadataService.updateIssueMetadata(
      firstIssue.id,
      { image: null },
      { env: appEnv }
    );
    const firstKey = 'issues/30000000-0000-4000-8000-000000000003.png';
    await metadataService.updateIssueMetadata(
      firstIssue.id,
      { image: { objectKey: firstKey, url: `/api/v1/uploads/issues/${path.basename(firstKey)}`, storageProvider: 'supabase' } },
      { env: appEnv }
    );
    const firstCasRes = await metadataService.restoreIssueImageMetadataIfUnchanged(
      firstIssue.id,
      firstKey,
      null,
      { env: appEnv }
    );
    assert.equal(firstCasRes.restored, true);
    assert.equal((await metadataService.getIssueMetadata(firstIssue.id, { env: appEnv })).image, null);
    assert.equal(
      (await metadataService.isImageReferencedByAnyIssue(firstKey, { env: appEnv })).referenced,
      false
    );

    // Simulate newer replacement winning (superseded seqKey -> seqNewKey); stale CAS against seqKey MUST return CONFLICT
    const newerKey = 'issues/40000000-0000-4000-8000-000000000004.png';
    await metadataService.updateIssueMetadata(
      issueId,
      { image: { objectKey: newerKey, url: `/api/v1/uploads/issues/${path.basename(newerKey)}`, storageProvider: 'supabase' } },
      { env: appEnv }
    );
    const staleCasRes = await metadataService.restoreIssueImageMetadataIfUnchanged(
      issueId,
      seqKey,
      { objectKey: winnerKey, url: winnerRes.body.data.url, storageProvider: 'supabase' },
      { env: appEnv }
    );
    assert.deepEqual(staleCasRes, { restored: false, reason: 'CONFLICT' });
    assert.equal(
      (await metadataService.getIssueMetadata(issueId, { env: appEnv })).image.objectKey,
      newerKey
    );

    // 3. Rollback storage delete failure self-heals via background cleanup queue instead of leaking orphaned Supabase objects
    const rollbackFailIssue = await mockPrisma.issue.create({
      data: {
        student_id: regStu.body.data.user.id,
        room_id: roomId,
        worker_id: workerId,
        title: 'Rollback delete failure self-heal',
        status: 'REVIEW',
      },
    });
    const objectsBeforeRollbackFail = supClient.objects.size;
    supClient.audit.failNextRemove = { statusCode: '502', message: 'Supabase remove down during rollback' };
    await assert.rejects(
      () =>
        uploadIssueImageController(
          {
            user: { id: regStu.body.data.user.id, role: 'STUDENT' },
            file: { buffer: VALID_PNG, mimetype: 'image/png', size: VALID_PNG.length },
            validated: { body: { issueId: rollbackFailIssue.id }, params: {}, query: {} },
            app: {
              locals: {
                env: appEnv,
                services: {
                  ...services,
                  metadata: {
                    ...metadataService,
                    appendHistoryEvent: async () => {
                      throw new Error('History write failed');
                    },
                  },
                },
              },
            },
          },
          { status() { return this; }, json() { return this; } }
        ),
      /History write failed/
    );
    // Orphaned object stayed in Supabase because remove failed, AND unbindUploadFromIssue scheduled it for immediate cleanup!
    assert.equal(supClient.objects.size, objectsBeforeRollbackFail + 1);
    const healSweep = await metadataService.cleanupExpiredUploads({
      storageService: storage,
      env: appEnv,
      nowMs: Date.now() + 5_000,
    });
    assert.equal(healSweep.deleted, 1);
    assert.equal(supClient.objects.size, objectsBeforeRollbackFail);

    // 4. Crashed worker stale 'deleting' claim self-heals after staleDeletionLeaseMs without starving cleanup queue
    const crashTimeMs = Date.now() - 120_000;
    const crashedKey = 'issues/50000000-0000-4000-8000-000000000005.png';
    await storage.uploadIssueImage(
      { buffer: VALID_PNG, mimetype: 'image/png', size: VALID_PNG.length },
      { objectKey: crashedKey }
    );
    await metadataService.recordUploadMetadata(
      crashedKey,
      {
        objectKey: crashedKey,
        url: `https://dcp.example.edu/api/v1/uploads/issues/${path.basename(crashedKey)}`,
        storageProvider: 'supabase',
        uploadedById: regStu.body.data.user.id,
        uploadedByRole: 'STUDENT',
        issueId: null,
        expiresAtMs: crashTimeMs - 10_000,
      },
      { env: appEnv }
    );
    // Simulate a worker crashing right after ATOMIC_CLAIM_EXPIRED_DELETE_LUA set deleting: true
    await redisClient.eval(
      '/* BUSY NOT_EXPIRED */',
      { keys: [`dcp:upload:${crashedKey}`], arguments: [String(crashTimeMs), '300000'] }
    );

    // Within active lease (< 300s) -> skipped cleanly as BUSY
    const activeLeaseSweep = await metadataService.cleanupExpiredUploads({
      storageService: storage,
      env: appEnv,
      nowMs: crashTimeMs + 30_000,
      staleDeletionLeaseMs: 300_000,
    });
    assert.equal(activeLeaseSweep.deleted, 0);
    assert.equal(activeLeaseSweep.skipped, 1);
    assert.ok(supClient.objects.has(`dcp-race-bucket/${crashedKey}`));

    // Once stale lease passes (>= 300s) -> crashed lock is reclaimed and object is deleted cleanly!
    const reclaimedSweep = await metadataService.cleanupExpiredUploads({
      storageService: storage,
      env: appEnv,
      nowMs: crashTimeMs + 350_000,
      staleDeletionLeaseMs: 300_000,
    });
    assert.equal(reclaimedSweep.deleted, 1);
    assert.equal(reclaimedSweep.skipped, 0);
    assert.equal(supClient.objects.has(`dcp-race-bucket/${crashedKey}`), false);
    assert.equal(await metadataService.getUploadMetadata(crashedKey, { env: appEnv }), null);
  });
});
