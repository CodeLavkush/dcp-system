import crypto from 'node:crypto';
import env from '../config/env.js';
import { getRedisClient, isRedisReady } from '../config/redis.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';

const metaKey = (issueId) => `dcp:issue:${issueId}:meta`;
const historyKey = (issueId) => `dcp:issue:${issueId}:history`;
const escalationLockKey = (issueId, level) =>
  `dcp:issue:${issueId}:escalated:${String(level).toLowerCase()}`;
const uploadKey = (objectKey) => `dcp:upload:${objectKey}`;

const UPLOAD_REF_PREFIX = 'dcp:upload:refs:';
const uploadRefKey = (objectKey) => `${UPLOAD_REF_PREFIX}${objectKey}`;

const UNBOUND_EXPIRES_KEY = 'dcp:uploads:unbound:expires';
const UNBOUND_USER_PREFIX = 'dcp:uploads:unbound:user:';
const userUnboundKey = (role, userId) => `${UNBOUND_USER_PREFIX}${role}:${userId}`;

// Fallback in-memory stores for unit/integration tests or non-production environments.
const sharedMemoryMeta = new Map();
const sharedMemoryHistory = new Map();
const sharedMemoryEscalationLocks = new Set();
const sharedMemoryUploads = new Map();
const sharedMemoryUploadRefs = new Map();

const ATOMIC_RESERVE_UNBOUND_UPLOAD_LUA = `
local active = redis.call('ZCOUNT', KEYS[1], '(' .. ARGV[1], '+inf')
if active >= tonumber(ARGV[2]) then
  return 'QUOTA_EXCEEDED'
end
if redis.call('EXISTS', KEYS[3]) == 1 then
  return 'CONFLICT'
end
redis.call('SET', KEYS[3], ARGV[5])
redis.call('ZADD', KEYS[2], tonumber(ARGV[4]), ARGV[3])
redis.call('ZADD', KEYS[1], tonumber(ARGV[4]), ARGV[3])
return 'OK'
`;

const ATOMIC_RECORD_UPLOAD_LUA = `
redis.call('SET', KEYS[1], ARGV[1])
if ARGV[3] == '1' then
  redis.call('ZREM', KEYS[2], ARGV[2])
  redis.call('ZREM', KEYS[3], ARGV[2])
elseif ARGV[4] ~= '' then
  local score = tonumber(ARGV[4])
  redis.call('ZADD', KEYS[2], score, ARGV[2])
  redis.call('ZADD', KEYS[3], score, ARGV[2])
end
return 'OK'
`;

const ATOMIC_BIND_UPLOAD_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return 'NOT_FOUND'
end
local data = cjson.decode(raw)
if data['deleting'] == true or data['pending'] == true then
  return 'NOT_FOUND'
end
if data['uploadedById'] ~= ARGV[2] or data['uploadedByRole'] ~= ARGV[3] then
  return 'FORBIDDEN'
end
if data['issueId'] and data['issueId'] ~= cjson.null and data['issueId'] ~= '' and data['issueId'] ~= ARGV[1] then
  return 'CONFLICT'
end
if (not data['issueId'] or data['issueId'] == cjson.null or data['issueId'] == '') and data['expiresAtMs'] and type(data['expiresAtMs']) == 'number' and data['expiresAtMs'] <= tonumber(ARGV[5]) then
  return 'EXPIRED'
end
data['issueId'] = ARGV[1]
data['boundAt'] = (data['boundAt'] and data['boundAt'] ~= cjson.null and data['boundAt'] ~= '') and data['boundAt'] or ARGV[4]
data['expiresAt'] = nil
data['expiresAtMs'] = nil
data['deleting'] = nil
data['pending'] = nil
if ARGV[8] and ARGV[8] ~= '' then
  data['url'] = ARGV[8]
end
local encoded = cjson.encode(data)
redis.call('SET', KEYS[1], encoded)
redis.call('ZREM', KEYS[2], ARGV[6])
redis.call('ZREM', ARGV[7] .. tostring(data['uploadedByRole']) .. ':' .. tostring(data['uploadedById']), ARGV[6])
if KEYS[3] and KEYS[3] ~= '' then
  redis.call('SADD', KEYS[3], ARGV[1])
end
return 'OK:' .. encoded
`;

const ATOMIC_UNBIND_UPLOAD_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return 'NOT_FOUND'
end
local data = cjson.decode(raw)
if data['issueId'] ~= ARGV[1] then
  return 'MISMATCH'
end
data['issueId'] = cjson.null
data['boundAt'] = cjson.null
data['expiresAt'] = ARGV[2]
data['expiresAtMs'] = tonumber(ARGV[3])
local encoded = cjson.encode(data)
redis.call('SET', KEYS[1], encoded)
redis.call('ZADD', KEYS[2], tonumber(ARGV[3]), ARGV[4])
redis.call('ZADD', KEYS[3], tonumber(ARGV[3]), ARGV[4])
redis.call('SREM', KEYS[4], ARGV[1])
return 'OK:' .. encoded
`;

const ATOMIC_CLAIM_UNBOUND_DELETE_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return 'NOT_FOUND'
end
local data = cjson.decode(raw)
if data['deleting'] == true or data['pending'] == true then
  return 'NOT_FOUND'
end
if data['uploadedById'] ~= ARGV[1] or data['uploadedByRole'] ~= ARGV[2] then
  return 'FORBIDDEN'
end
if data['issueId'] and data['issueId'] ~= cjson.null and data['issueId'] ~= '' then
  return 'BOUND'
end
data['deleting'] = true
local encoded = cjson.encode(data)
redis.call('SET', KEYS[1], encoded)
return 'OK:' .. encoded
`;

const ATOMIC_CLAIM_EXPIRED_DELETE_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return 'NOT_FOUND'
end
local data = cjson.decode(raw)
if data['deleting'] == true then
  return 'BUSY'
end
if data['issueId'] and data['issueId'] ~= cjson.null and data['issueId'] ~= '' then
  return 'BOUND'
end
if not (data['expiresAtMs'] and type(data['expiresAtMs']) == 'number' and data['expiresAtMs'] <= tonumber(ARGV[1])) then
  return 'NOT_EXPIRED'
end
data['deleting'] = true
local encoded = cjson.encode(data)
redis.call('SET', KEYS[1], encoded)
return 'OK:' .. encoded
`;

const ATOMIC_META_MERGE_LUA = `
local raw = redis.call('GET', KEYS[1])
local base = raw and cjson.decode(raw) or cjson.decode(ARGV[3])
local oldObjectKey = nil
if type(base['image']) == 'table' and type(base['image']['objectKey']) == 'string' and base['image']['objectKey'] ~= '' then
  oldObjectKey = base['image']['objectKey']
end
local patch = cjson.decode(ARGV[1])
if type(base['escalation']) ~= 'table' then
  base['escalation'] = cjson.decode(ARGV[3])['escalation']
end
for k, v in pairs(patch) do
  if k == 'escalation' and type(v) == 'table' then
    for ek, ev in pairs(v) do
      base['escalation'][ek] = ev
    end
  elseif k == 'timer' and type(v) == 'table' and type(base['timer']) == 'table' then
    for tk, tv in pairs(v) do
      base['timer'][tk] = tv
    end
  else
    base[k] = v
  end
end
base['updatedAt'] = ARGV[2]
local newObjectKey = nil
if type(base['image']) == 'table' and type(base['image']['objectKey']) == 'string' and base['image']['objectKey'] ~= '' then
  newObjectKey = base['image']['objectKey']
end
local encoded = cjson.encode(base)
redis.call('SET', KEYS[1], encoded)
if ARGV[4] and ARGV[4] ~= '' and ARGV[5] and ARGV[5] ~= '' then
  if oldObjectKey and oldObjectKey ~= newObjectKey then
    redis.call('SREM', ARGV[5] .. oldObjectKey, ARGV[4])
  end
  if newObjectKey then
    redis.call('SADD', ARGV[5] .. newObjectKey, ARGV[4])
  end
end
return encoded
`;

function defaultMetadata() {
  return {
    workflowState: null,
    image: null,
    rejectionReason: null,
    rejectedByWorkerId: null,
    adminRejectionReason: null,
    progressNote: null,
    resolutionNote: null,
    timer: null,
    escalation: {
      middleSent: false,
      middleSentAt: null,
      topSent: false,
      topSentAt: null,
    },
    updatedAt: null,
  };
}

export function hydrateMetadata(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const base = defaultMetadata();
  let nextTimer = base.timer;
  if (raw.timer !== undefined) {
    nextTimer =
      raw.timer && typeof raw.timer === 'object' ? { ...raw.timer } : raw.timer;
  }

  return {
    ...base,
    ...raw,
    timer: nextTimer,
    escalation: {
      ...base.escalation,
      ...(raw.escalation && typeof raw.escalation === 'object'
        ? raw.escalation
        : {}),
    },
    updatedAt: raw.updatedAt ?? base.updatedAt ?? null,
  };
}

function mergeMetadata(existing, patch, nowIso = new Date().toISOString()) {
  const base = existing || defaultMetadata();
  let nextTimer = base.timer ?? null;
  if (patch.timer !== undefined) {
    if (patch.timer === null) {
      nextTimer = null;
    } else if (
      typeof base.timer === 'object' &&
      base.timer !== null &&
      typeof patch.timer === 'object'
    ) {
      nextTimer = {
        ...base.timer,
        ...patch.timer,
      };
    } else {
      nextTimer = patch.timer;
    }
  }

  return {
    ...base,
    ...patch,
    timer: nextTimer,
    escalation: {
      ...base.escalation,
      ...(patch.escalation || {}),
    },
    updatedAt: nowIso,
  };
}

export function createMetadataService(defaultOptions = {}) {
  const hasCustomDeps = Object.keys(defaultOptions).length > 0;
  const memoryMeta =
    defaultOptions.memoryMeta ||
    (hasCustomDeps ? new Map() : sharedMemoryMeta);
  const memoryHistory =
    defaultOptions.memoryHistory ||
    (hasCustomDeps ? new Map() : sharedMemoryHistory);
  const memoryEscalationLocks =
    defaultOptions.memoryEscalationLocks ||
    (hasCustomDeps ? new Set() : sharedMemoryEscalationLocks);
  const memoryUploads =
    defaultOptions.memoryUploads ||
    (hasCustomDeps ? new Map() : sharedMemoryUploads);

  const memoryUploadRefs =
    defaultOptions.memoryUploadRefs ||
    (hasCustomDeps ? new Map() : sharedMemoryUploadRefs);

  const getRedis = defaultOptions.getRedis || getRedisClient;
  const checkRedisReady = defaultOptions.checkRedisReady || isRedisReady;
  const defaultEnv = defaultOptions.env || env;

  function isProductionMode(options = {}) {
    const appEnv = options?.env || defaultOptions.env || defaultEnv;
    return appEnv?.NODE_ENV === 'production';
  }

  function syncMemoryUploadRef(issueId, prevObjectKey, nextObjectKey) {
    if (prevObjectKey && prevObjectKey !== nextObjectKey) {
      const oldSet = memoryUploadRefs.get(prevObjectKey);
      if (oldSet) {
        oldSet.delete(String(issueId));
        if (oldSet.size === 0) {
          memoryUploadRefs.delete(prevObjectKey);
        }
      }
    }
    if (nextObjectKey) {
      if (!memoryUploadRefs.has(nextObjectKey)) {
        memoryUploadRefs.set(nextObjectKey, new Set());
      }
      memoryUploadRefs.get(nextObjectKey).add(String(issueId));
    }
  }

  async function getIssueMetadata(issueId, options = {}) {
    const isProduction = isProductionMode(options);
    if (checkRedisReady()) {
      try {
        const raw = await getRedis().get(metaKey(issueId));
        if (raw) {
          return hydrateMetadata(JSON.parse(raw));
        }
        return isProduction ? null : hydrateMetadata(memoryMeta.get(issueId) || null);
      } catch (err) {
        logger.warn('Redis getIssueMetadata failed', {
          issueId,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Issue metadata service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Issue metadata service temporarily unavailable');
    }
    return hydrateMetadata(memoryMeta.get(issueId) || null);
  }

  async function getManyIssueMetadata(issueIds, options = {}) {
    const result = new Map();
    if (!Array.isArray(issueIds) || issueIds.length === 0) {
      return result;
    }

    const isProduction = isProductionMode(options);
    if (checkRedisReady()) {
      try {
        const keys = issueIds.map((id) => metaKey(id));
        const values = await getRedis().mGet(keys);
        issueIds.forEach((id, idx) => {
          if (values[idx]) {
            const parsed = hydrateMetadata(JSON.parse(values[idx]));
            if (parsed) {
              result.set(id, parsed);
            }
          } else if (!isProduction && memoryMeta.has(id)) {
            const cached = hydrateMetadata(memoryMeta.get(id));
            if (cached) {
              result.set(id, cached);
            }
          }
        });
        return result;
      } catch (err) {
        logger.warn('Redis getManyIssueMetadata failed', {
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Issue metadata service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Issue metadata service temporarily unavailable');
    }

    for (const id of issueIds) {
      if (memoryMeta.has(id)) {
        const cached = hydrateMetadata(memoryMeta.get(id));
        if (cached) {
          result.set(id, cached);
        }
      }
    }
    return result;
  }

  async function updateIssueMetadata(issueId, patch, options = {}) {
    const nowIso = new Date().toISOString();
    const isProduction = isProductionMode(options);

    if (checkRedisReady()) {
      try {
        const encoded = await getRedis().eval(ATOMIC_META_MERGE_LUA, {
          keys: [metaKey(issueId)],
          arguments: [
            JSON.stringify(patch),
            nowIso,
            JSON.stringify(defaultMetadata()),
            String(issueId),
            UPLOAD_REF_PREFIX,
          ],
        });
        memoryMeta.delete(issueId);
        return hydrateMetadata(JSON.parse(encoded));
      } catch (err) {
        logger.warn('Redis updateIssueMetadata failed', {
          issueId,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Issue metadata service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Issue metadata service temporarily unavailable');
    }

    const existing = memoryMeta.get(issueId) || null;
    const prevObjectKey = existing?.image?.objectKey || null;
    const next = mergeMetadata(existing, patch, nowIso);
    const nextObjectKey = next?.image?.objectKey || null;
    memoryMeta.set(issueId, next);
    syncMemoryUploadRef(issueId, prevObjectKey, nextObjectKey);
    return hydrateMetadata(next);
  }

  async function appendHistoryEvent(issueId, event, options = {}) {
    const isProduction = isProductionMode(options);
    const entry = {
      id: crypto.randomUUID(),
      issueId,
      type: event.type,
      actorRole: event.actorRole || 'SYSTEM',
      actorId: event.actorId || null,
      message: event.message || '',
      details: event.details || {},
      createdAt: new Date().toISOString(),
    };

    if (checkRedisReady()) {
      try {
        await getRedis().rPush(historyKey(issueId), JSON.stringify(entry));
        memoryHistory.delete(issueId);
        return entry;
      } catch (err) {
        logger.warn('Redis appendHistoryEvent failed', {
          issueId,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Issue history service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Issue history service temporarily unavailable');
    }

    const list = memoryHistory.get(issueId) || [];
    list.push(entry);
    memoryHistory.set(issueId, list);
    return entry;
  }

  async function getIssueHistory(issueId, options = {}) {
    const isProduction = isProductionMode(options);
    if (checkRedisReady()) {
      try {
        const items = await getRedis().lRange(historyKey(issueId), 0, -1);
        if (items && items.length > 0) {
          return items.map((item) => JSON.parse(item));
        }
        return isProduction ? [] : memoryHistory.get(issueId) || [];
      } catch (err) {
        logger.warn('Redis getIssueHistory failed', {
          issueId,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Issue history service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Issue history service temporarily unavailable');
    }
    return memoryHistory.get(issueId) || [];
  }

  async function claimEscalationLevel(issueId, level, options = {}) {
    const isProduction = isProductionMode(options);
    const lockId = escalationLockKey(issueId, level);

    if (checkRedisReady()) {
      try {
        const res = await getRedis().set(lockId, '1', { NX: true });
        if (res === 'OK') {
          memoryEscalationLocks.delete(lockId);
          return true;
        }
        return false;
      } catch (err) {
        logger.warn('Redis claimEscalationLevel failed', {
          issueId,
          level,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Escalation lock service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Escalation lock service temporarily unavailable');
    }

    if (memoryEscalationLocks.has(lockId)) {
      return false;
    }
    memoryEscalationLocks.add(lockId);
    return true;
  }

  async function releaseEscalationClaim(issueId, level) {
    const lockId = escalationLockKey(issueId, level);
    memoryEscalationLocks.delete(lockId);

    if (checkRedisReady()) {
      try {
        await getRedis().del(lockId);
      } catch (err) {
        logger.warn('Redis releaseEscalationClaim failed', {
          issueId,
          level,
          error: err.message,
        });
      }
    }
  }

  async function markEscalationCompleted(
    issueId,
    level,
    recipientEmail,
    options = {}
  ) {
    const timestamp = new Date().toISOString();
    const patch =
      level === 'MIDDLE'
        ? { escalation: { middleSent: true, middleSentAt: timestamp } }
        : { escalation: { topSent: true, topSentAt: timestamp } };

    await updateIssueMetadata(issueId, patch, options);
    await appendHistoryEvent(
      issueId,
      {
        type: level === 'MIDDLE' ? 'ESCALATED_MIDDLE' : 'ESCALATED_TOP',
        actorRole: 'SYSTEM',
        message: `Issue escalated to ${level.toLowerCase()}-level authority (${recipientEmail})`,
        details: { level, recipientEmail },
      },
      options
    );
  }

  function clearMemoryIssueMetadata() {
    memoryMeta.clear();
    memoryHistory.clear();
    memoryEscalationLocks.clear();
    memoryUploads.clear();
    memoryUploadRefs.clear();
  }

  async function countActiveUnboundUploads(
    actorRole,
    actorId,
    options = {}
  ) {
    const appEnv = options.env || defaultEnv;
    const nowMs = options.nowMs ?? Date.now();
    const isProduction = appEnv?.NODE_ENV === 'production';

    if (checkRedisReady()) {
      try {
        const client = getRedis();
        const key = userUnboundKey(actorRole, actorId);
        return await client.zCount(key, `(${nowMs}`, '+inf');
      } catch (err) {
        logger.error('Failed to count active unbound uploads in Redis', {
          actorRole,
          actorId,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Upload metadata service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Upload metadata service temporarily unavailable');
    }

    let count = 0;
    for (const record of memoryUploads.values()) {
      if (
        record &&
        !record.issueId &&
        !record.deleting &&
        record.uploadedByRole === actorRole &&
        record.uploadedById === actorId &&
        (!record.expiresAtMs || record.expiresAtMs > nowMs)
      ) {
        count += 1;
      }
    }
    return count;
  }

  async function reserveUnboundUploadSlot(
    objectKey,
    reservationData,
    options = {}
  ) {
    const appEnv = options.env || defaultEnv;
    const isProduction = isProductionMode(options);
    const nowMs = options.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const ttlSeconds = Number(
      reservationData.ttlSeconds ?? appEnv?.UNBOUND_UPLOAD_TTL_SECONDS ?? 3600
    );
    const expiresAtMs =
      reservationData.expiresAtMs ?? nowMs + Math.max(1, ttlSeconds) * 1000;
    const maxUnbound = Number(
      options.maxUnbound ?? appEnv?.MAX_UNBOUND_UPLOADS_PER_USER ?? 5
    );

    const record = {
      objectKey,
      fileName: reservationData.fileName || objectKey.split('/').pop(),
      url: null,
      mimeType: reservationData.mimeType || null,
      size: reservationData.size ?? null,
      storageProvider: null,
      uploadedById: reservationData.uploadedById,
      uploadedByRole: reservationData.uploadedByRole,
      issueId: null,
      createdAt: reservationData.createdAt || nowIso,
      boundAt: null,
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresAtMs,
      pending: true,
    };

    if (checkRedisReady()) {
      try {
        const client = getRedis();
        const res = await client.eval(ATOMIC_RESERVE_UNBOUND_UPLOAD_LUA, {
          keys: [
            userUnboundKey(record.uploadedByRole, record.uploadedById),
            UNBOUND_EXPIRES_KEY,
            uploadKey(objectKey),
          ],
          arguments: [
            String(nowMs),
            String(maxUnbound),
            String(objectKey),
            String(expiresAtMs),
            JSON.stringify(record),
          ],
        });

        if (res === 'QUOTA_EXCEEDED') {
          return { status: 'QUOTA_EXCEEDED', record: null };
        }
        if (res === 'CONFLICT') {
          return { status: 'CONFLICT', record: null };
        }
        memoryUploads.delete(objectKey);
        return { status: 'OK', record };
      } catch (err) {
        logger.error('Redis reserveUnboundUploadSlot failed', {
          objectKey,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Upload metadata service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Upload metadata service temporarily unavailable');
    }

    let activeCount = 0;
    for (const existing of memoryUploads.values()) {
      if (
        existing &&
        !existing.issueId &&
        !existing.deleting &&
        existing.uploadedByRole === record.uploadedByRole &&
        existing.uploadedById === record.uploadedById &&
        (!existing.expiresAtMs || existing.expiresAtMs > nowMs)
      ) {
        activeCount += 1;
      }
    }
    if (activeCount >= maxUnbound) {
      return { status: 'QUOTA_EXCEEDED', record: null };
    }
    if (memoryUploads.has(objectKey)) {
      return { status: 'CONFLICT', record: null };
    }
    memoryUploads.set(objectKey, record);
    return { status: 'OK', record: { ...record } };
  }

  async function releaseUploadReservation(objectKey, record = null) {
    memoryUploads.delete(objectKey);

    if (checkRedisReady()) {
      try {
        const client = getRedis();
        let effectiveRecord = record;
        if (!effectiveRecord) {
          const raw = await client.get(uploadKey(objectKey));
          effectiveRecord = raw ? JSON.parse(raw) : null;
        }
        await removeFromUnboundIndexes(objectKey, effectiveRecord);
        await client.del(uploadKey(objectKey));
      } catch (err) {
        logger.warn('Failed to release upload reservation in Redis', {
          objectKey,
          error: err.message,
        });
      }
    }
  }

  async function recordUploadMetadata(objectKey, uploadData, options = {}) {
    const appEnv = options.env || defaultEnv;
    const isProduction = isProductionMode(options);
    const nowMs = options.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const isBound = Boolean(uploadData.issueId);
    const ttlSeconds = Number(
      uploadData.ttlSeconds ?? appEnv?.UNBOUND_UPLOAD_TTL_SECONDS ?? 3600
    );
    const expiresAtMs = isBound
      ? null
      : uploadData.expiresAtMs ?? nowMs + Math.max(1, ttlSeconds) * 1000;

    const record = {
      objectKey,
      fileName: uploadData.fileName || objectKey.split('/').pop(),
      url: uploadData.url || null,
      mimeType: uploadData.mimeType || null,
      size: uploadData.size ?? null,
      storageProvider: uploadData.storageProvider || 'local',
      uploadedById: uploadData.uploadedById,
      uploadedByRole: uploadData.uploadedByRole,
      issueId: uploadData.issueId || null,
      createdAt: uploadData.createdAt || nowIso,
      boundAt: isBound ? uploadData.boundAt || nowIso : null,
      ...(expiresAtMs !== null
        ? {
            expiresAt: new Date(expiresAtMs).toISOString(),
            expiresAtMs,
          }
        : {}),
    };

    if (checkRedisReady()) {
      try {
        const client = getRedis();
        await client.eval(ATOMIC_RECORD_UPLOAD_LUA, {
          keys: [
            uploadKey(objectKey),
            UNBOUND_EXPIRES_KEY,
            userUnboundKey(record.uploadedByRole, record.uploadedById),
          ],
          arguments: [
            JSON.stringify(record),
            String(objectKey),
            isBound ? '1' : '0',
            expiresAtMs !== null ? String(expiresAtMs) : '',
          ],
        });
        memoryUploads.delete(objectKey);
        return record;
      } catch (err) {
        logger.error('Redis recordUploadMetadata failed', {
          objectKey,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Upload metadata service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Upload metadata service temporarily unavailable');
    }

    memoryUploads.set(objectKey, record);
    return { ...record };
  }

  async function getUploadMetadata(objectKey, options = {}) {
    if (!objectKey) return null;
    const isProduction = isProductionMode(options);

    if (checkRedisReady()) {
      try {
        const raw = await getRedis().get(uploadKey(objectKey));
        if (raw) {
          return JSON.parse(raw);
        }
        return isProduction ? null : memoryUploads.get(objectKey) || null;
      } catch (err) {
        logger.warn('Redis getUploadMetadata failed', {
          objectKey,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Upload metadata service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Upload metadata service temporarily unavailable');
    }

    const cached = memoryUploads.get(objectKey);
    return cached ? { ...cached } : null;
  }

  async function bindUploadToIssue(
    objectKey,
    { issueId, actorId, actorRole, url = '', nowMs = Date.now(), env: callEnv }
  ) {
    const isProduction = isProductionMode({ env: callEnv });
    const nowIso = new Date(nowMs).toISOString();

    if (checkRedisReady()) {
      try {
        const result = await getRedis().eval(ATOMIC_BIND_UPLOAD_LUA, {
          keys: [
            uploadKey(objectKey),
            UNBOUND_EXPIRES_KEY,
            uploadRefKey(objectKey),
          ],
          arguments: [
            String(issueId),
            String(actorId),
            String(actorRole),
            nowIso,
            String(nowMs),
            String(objectKey),
            UNBOUND_USER_PREFIX,
            String(url || ''),
          ],
        });

        if (result === 'NOT_FOUND') {
          return { status: 'NOT_FOUND', record: null };
        }
        if (result === 'FORBIDDEN') {
          return { status: 'FORBIDDEN', record: null };
        }
        if (result === 'CONFLICT') {
          return { status: 'CONFLICT', record: null };
        }
        if (result === 'EXPIRED') {
          return { status: 'EXPIRED', record: null };
        }
        if (typeof result === 'string' && result.startsWith('OK:')) {
          memoryUploads.delete(objectKey);
          return { status: 'OK', record: JSON.parse(result.slice(3)) };
        }
      } catch (err) {
        logger.warn('Redis bindUploadToIssue failed', {
          objectKey,
          issueId,
          error: err.message,
        });
        if (isProduction) {
          throw new ApiError(503, 'Upload metadata service temporarily unavailable');
        }
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Upload metadata service temporarily unavailable');
    }

    const existing = memoryUploads.get(objectKey);
    if (!existing || existing.deleting || existing.pending) {
      return { status: 'NOT_FOUND', record: null };
    }
    if (
      existing.uploadedById !== actorId ||
      existing.uploadedByRole !== actorRole
    ) {
      return { status: 'FORBIDDEN', record: null };
    }
    if (existing.issueId && existing.issueId !== issueId) {
      return { status: 'CONFLICT', record: null };
    }
    if (
      !existing.issueId &&
      typeof existing.expiresAtMs === 'number' &&
      existing.expiresAtMs <= nowMs
    ) {
      return { status: 'EXPIRED', record: null };
    }

    const updated = {
      ...existing,
      issueId,
      boundAt: existing.boundAt || nowIso,
      ...(url ? { url } : {}),
    };
    delete updated.expiresAt;
    delete updated.expiresAtMs;
    delete updated.deleting;
    delete updated.pending;
    memoryUploads.set(objectKey, updated);
    syncMemoryUploadRef(issueId, null, objectKey);
    return { status: 'OK', record: { ...updated } };
  }

  async function unbindUploadFromIssue(
    objectKey,
    { issueId, nowMs = Date.now(), env: callEnv } = {}
  ) {
    if (!objectKey || !issueId) return false;
    const appEnv = callEnv || defaultEnv;
    const ttlSeconds = Number(appEnv?.UNBOUND_UPLOAD_TTL_SECONDS ?? 3600);
    const expiresAtMs = nowMs + Math.max(1, ttlSeconds) * 1000;
    const expiresAtIso = new Date(expiresAtMs).toISOString();

    if (checkRedisReady()) {
      try {
        const client = getRedis();
        const raw = await client.get(uploadKey(objectKey));
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        if (parsed.issueId !== issueId) return false;

        const res = await client.eval(ATOMIC_UNBIND_UPLOAD_LUA, {
          keys: [
            uploadKey(objectKey),
            UNBOUND_EXPIRES_KEY,
            userUnboundKey(parsed.uploadedByRole, parsed.uploadedById),
            uploadRefKey(objectKey),
          ],
          arguments: [
            String(issueId),
            expiresAtIso,
            String(expiresAtMs),
            String(objectKey),
          ],
        });
        return typeof res === 'string' && res.startsWith('OK:');
      } catch (err) {
        logger.warn('Failed to unbind upload during rollback', {
          objectKey,
          issueId,
          error: err.message,
        });
        return false;
      }
    }

    const mem = memoryUploads.get(objectKey);
    if (!mem || mem.issueId !== issueId) {
      return false;
    }
    memoryUploads.set(objectKey, {
      ...mem,
      issueId: null,
      boundAt: null,
      expiresAt: expiresAtIso,
      expiresAtMs,
    });
    syncMemoryUploadRef(issueId, objectKey, null);
    return true;
  }

  async function cleanupRolledBackIssueMetadata(
    issueId,
    objectKey = null
  ) {
    if (!issueId) return;
    const memMeta = memoryMeta.get(issueId);
    const refKey = objectKey || memMeta?.image?.objectKey || null;
    memoryMeta.delete(issueId);
    memoryHistory.delete(issueId);
    if (refKey) {
      syncMemoryUploadRef(issueId, refKey, null);
    }

    if (checkRedisReady()) {
      try {
        const client = getRedis();
        let redisRefKey = refKey;
        if (!redisRefKey) {
          const raw = await client.get(metaKey(issueId));
          if (raw) {
            const parsed = JSON.parse(raw);
            redisRefKey = parsed?.image?.objectKey || null;
          }
        }
        await client.del(metaKey(issueId));
        await client.del(historyKey(issueId));
        if (redisRefKey) {
          await client.sRem(uploadRefKey(redisRefKey), String(issueId));
        }
      } catch (err) {
        logger.warn('Failed to clean up rolled-back issue metadata in Redis', {
          issueId,
          error: err.message,
        });
      }
    }
  }

  async function claimUnboundUploadForDeletion(
    objectKey,
    { actorId, actorRole, nowMs = Date.now(), env: callEnv }
  ) {
    const isProduction = isProductionMode({ env: callEnv });
    if (checkRedisReady()) {
      try {
        const result = await getRedis().eval(ATOMIC_CLAIM_UNBOUND_DELETE_LUA, {
          keys: [uploadKey(objectKey)],
          arguments: [String(actorId), String(actorRole), String(nowMs)],
        });

        if (result === 'NOT_FOUND') {
          return { status: 'NOT_FOUND', record: null };
        }
        if (result === 'FORBIDDEN') {
          return { status: 'FORBIDDEN', record: null };
        }
        if (result === 'BOUND') {
          return { status: 'BOUND', record: null };
        }
        if (typeof result === 'string' && result.startsWith('OK:')) {
          return { status: 'OK', record: JSON.parse(result.slice(3)) };
        }
      } catch (err) {
        logger.error('Redis claimUnboundUploadForDeletion failed', {
          objectKey,
          error: err.message,
        });
        throw new ApiError(503, 'Upload metadata service temporarily unavailable');
      }
    } else if (isProduction) {
      throw new ApiError(503, 'Upload metadata service temporarily unavailable');
    }

    const existing = memoryUploads.get(objectKey);
    if (!existing || existing.deleting || existing.pending) {
      return { status: 'NOT_FOUND', record: null };
    }
    if (
      existing.uploadedById !== actorId ||
      existing.uploadedByRole !== actorRole
    ) {
      return { status: 'FORBIDDEN', record: null };
    }
    if (existing.issueId) {
      return { status: 'BOUND', record: null };
    }

    const updated = { ...existing, deleting: true };
    memoryUploads.set(objectKey, updated);
    return { status: 'OK', record: { ...updated } };
  }

  async function releaseUploadDeletionClaim(objectKey) {
    if (checkRedisReady()) {
      try {
        const client = getRedis();
        const raw = await client.get(uploadKey(objectKey));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.deleting) {
            delete parsed.deleting;
            await client.set(uploadKey(objectKey), JSON.stringify(parsed));
          }
        }
      } catch (err) {
        logger.warn('Failed to release upload deletion claim in Redis', {
          objectKey,
          error: err.message,
        });
      }
    }

    const mem = memoryUploads.get(objectKey);
    if (mem && mem.deleting) {
      const next = { ...mem };
      delete next.deleting;
      memoryUploads.set(objectKey, next);
    }
  }

  async function removeFromUnboundIndexes(
    objectKey,
    record = null,
    options = {}
  ) {
    if (!checkRedisReady()) {
      return;
    }
    try {
      const client = getRedis();
      await client.zRem(UNBOUND_EXPIRES_KEY, objectKey);
      const role = record?.uploadedByRole || options.userFilter?.role;
      const userId = record?.uploadedById || options.userFilter?.id;
      if (role && userId) {
        await client.zRem(userUnboundKey(role, userId), objectKey);
      }
    } catch (err) {
      logger.warn('Failed to remove upload from unbound ZSET indexes', {
        objectKey,
        error: err.message,
      });
    }
  }

  async function finalizeDeleteUploadMetadata(
    objectKey,
    record = null,
    options = {}
  ) {
    memoryUploads.delete(objectKey);

    if (checkRedisReady()) {
      try {
        const client = getRedis();
        await removeFromUnboundIndexes(objectKey, record, options);
        await client.del(uploadKey(objectKey));
      } catch (err) {
        logger.warn('Failed to delete upload metadata key in Redis', {
          objectKey,
          error: err.message,
        });
      }
    }
  }

  async function isImageReferencedByAnyIssue(objectKey, options = {}) {
    if (!objectKey) {
      return { referenced: false, uncertain: false };
    }

    const excludeIssueId = options.excludeIssueId
      ? String(options.excludeIssueId)
      : null;
    const isProduction = isProductionMode(options);

    if (checkRedisReady()) {
      try {
        const client = getRedis();
        const refIssueIds = await client.sMembers(uploadRefKey(objectKey));
        const list = Array.isArray(refIssueIds) ? refIssueIds : [];
        const remaining = excludeIssueId
          ? list.filter((id) => String(id) !== excludeIssueId)
          : list;
        return { referenced: remaining.length > 0, uncertain: false };
      } catch (err) {
        logger.warn(
          'Redis reference index lookup failed; treating image as potentially referenced for safety',
          { objectKey, error: err.message }
        );
        return { referenced: true, uncertain: true };
      }
    } else if (isProduction) {
      return { referenced: true, uncertain: true };
    }

    const memRefs = memoryUploadRefs.get(objectKey);
    if (memRefs && memRefs.size > 0) {
      for (const id of memRefs) {
        if (!excludeIssueId || String(id) !== excludeIssueId) {
          return { referenced: true, uncertain: false };
        }
      }
    }

    for (const [issueId, meta] of memoryMeta.entries()) {
      if (excludeIssueId && String(issueId) === excludeIssueId) {
        continue;
      }
      if (meta?.image?.objectKey === objectKey) {
        return { referenced: true, uncertain: false };
      }
    }

    return { referenced: false, uncertain: false };
  }

  async function cleanupExpiredUploads(options = {}) {
    const storageService = options.storageService;
    if (!storageService || typeof storageService.deleteIssueImage !== 'function') {
      throw new Error('cleanupExpiredUploads requires storageService');
    }

    const appEnv = options.env || defaultEnv;
    const isProduction = appEnv?.NODE_ENV === 'production';
    const nowMs = options.nowMs ?? Date.now();
    const batchSize = options.batchSize ?? 100;
    const userFilter = options.userFilter || null;

    if (isProduction && !checkRedisReady()) {
      logger.warn(
        'Skipping expired upload cleanup because Redis is unavailable in production'
      );
      return {
        deleted: 0,
        skipped: 0,
        abortedReason: 'REDIS_UNAVAILABLE',
      };
    }

    let candidates = [];
    const usingRedis = checkRedisReady();

    if (usingRedis) {
      try {
        const client = getRedis();
        const indexKey = userFilter
          ? userUnboundKey(userFilter.role, userFilter.id)
          : UNBOUND_EXPIRES_KEY;
        candidates = await client.zRangeByScore(indexKey, '-inf', nowMs, {
          LIMIT: { offset: 0, count: batchSize },
        });
      } catch (err) {
        logger.warn(
          'Aborting expired upload cleanup due to Redis ZSET read error',
          { error: err.message }
        );
        return {
          deleted: 0,
          skipped: 0,
          abortedReason: 'REDIS_ERROR',
        };
      }
    } else {
      for (const record of memoryUploads.values()) {
        if (
          record &&
          !record.issueId &&
          !record.deleting &&
          typeof record.expiresAtMs === 'number' &&
          record.expiresAtMs <= nowMs &&
          (!userFilter ||
            (record.uploadedByRole === userFilter.role &&
              record.uploadedById === userFilter.id))
        ) {
          candidates.push(record.objectKey);
          if (candidates.length >= batchSize) {
            break;
          }
        }
      }
    }

    let deleted = 0;
    let skipped = 0;

    for (const objectKey of candidates) {
      let record = null;
      if (usingRedis) {
        try {
          const raw = await getRedis().get(uploadKey(objectKey));
          record = raw ? JSON.parse(raw) : null;
        } catch (err) {
          logger.warn('Aborting cleanup on Redis upload metadata read error', {
            objectKey,
            error: err.message,
          });
          return {
            deleted,
            skipped,
            abortedReason: 'REDIS_ERROR',
          };
        }
      } else {
        record = memoryUploads.get(objectKey) || null;
      }

      if (!record) {
        await removeFromUnboundIndexes(objectKey, null, { userFilter });
        skipped += 1;
        continue;
      }

      if (record.issueId) {
        await removeFromUnboundIndexes(objectKey, record, { userFilter });
        skipped += 1;
        continue;
      }

      if (typeof record.expiresAtMs !== 'number' || record.expiresAtMs > nowMs) {
        skipped += 1;
        continue;
      }

      const refCheck = await isImageReferencedByAnyIssue(objectKey, {
        env: appEnv,
      });
      if (refCheck.uncertain) {
        return {
          deleted,
          skipped,
          abortedReason: 'REDIS_ERROR',
        };
      }
      if (refCheck.referenced) {
        skipped += 1;
        continue;
      }

      let claimedRecord = null;
      if (usingRedis) {
        try {
          const claimRes = await getRedis().eval(ATOMIC_CLAIM_EXPIRED_DELETE_LUA, {
            keys: [uploadKey(objectKey)],
            arguments: [String(nowMs)],
          });
          if (typeof claimRes === 'string' && claimRes.startsWith('OK:')) {
            claimedRecord = JSON.parse(claimRes.slice(3));
          } else {
            if (claimRes === 'BOUND' || claimRes === 'NOT_FOUND') {
              await removeFromUnboundIndexes(objectKey, record, { userFilter });
            }
            skipped += 1;
            continue;
          }
        } catch (err) {
          logger.warn('Aborting cleanup on Redis delete claim error', {
            objectKey,
            error: err.message,
          });
          return {
            deleted,
            skipped,
            abortedReason: 'REDIS_ERROR',
          };
        }
      } else {
        if (record.issueId || record.deleting || record.expiresAtMs > nowMs) {
          skipped += 1;
          continue;
        }
        claimedRecord = { ...record, deleting: true };
        memoryUploads.set(objectKey, claimedRecord);
      }

      try {
        await storageService.deleteIssueImage(objectKey, {
          storageProvider: claimedRecord.storageProvider,
          env: appEnv,
        });
      } catch (err) {
        logger.warn('Expired upload physical deletion failed; will retry later', {
          objectKey,
          storageProvider: claimedRecord.storageProvider,
          error: err.message,
        });
        await releaseUploadDeletionClaim(objectKey);
        skipped += 1;
        continue;
      }

      await finalizeDeleteUploadMetadata(objectKey, claimedRecord);
      deleted += 1;
    }

    return { deleted, skipped };
  }

  return {
    getIssueMetadata,
    getManyIssueMetadata,
    updateIssueMetadata,
    appendHistoryEvent,
    getIssueHistory,
    claimEscalationLevel,
    releaseEscalationClaim,
    markEscalationCompleted,
    clearMemoryIssueMetadata,
    countActiveUnboundUploads,
    reserveUnboundUploadSlot,
    releaseUploadReservation,
    recordUploadMetadata,
    getUploadMetadata,
    bindUploadToIssue,
    unbindUploadFromIssue,
    cleanupRolledBackIssueMetadata,
    claimUnboundUploadForDeletion,
    releaseUploadDeletionClaim,
    finalizeDeleteUploadMetadata,
    isImageReferencedByAnyIssue,
    cleanupExpiredUploads,
  };
}

const defaultMetadataService = createMetadataService();

export const getIssueMetadata = defaultMetadataService.getIssueMetadata;
export const getManyIssueMetadata = defaultMetadataService.getManyIssueMetadata;
export const updateIssueMetadata = defaultMetadataService.updateIssueMetadata;
export const appendHistoryEvent = defaultMetadataService.appendHistoryEvent;
export const getIssueHistory = defaultMetadataService.getIssueHistory;
export const claimEscalationLevel = defaultMetadataService.claimEscalationLevel;
export const releaseEscalationClaim =
  defaultMetadataService.releaseEscalationClaim;
export const markEscalationCompleted =
  defaultMetadataService.markEscalationCompleted;
export const clearMemoryIssueMetadata =
  defaultMetadataService.clearMemoryIssueMetadata;
export const countActiveUnboundUploads =
  defaultMetadataService.countActiveUnboundUploads;
export const reserveUnboundUploadSlot =
  defaultMetadataService.reserveUnboundUploadSlot;
export const releaseUploadReservation =
  defaultMetadataService.releaseUploadReservation;
export const recordUploadMetadata = defaultMetadataService.recordUploadMetadata;
export const getUploadMetadata = defaultMetadataService.getUploadMetadata;
export const bindUploadToIssue = defaultMetadataService.bindUploadToIssue;
export const unbindUploadFromIssue =
  defaultMetadataService.unbindUploadFromIssue;
export const cleanupRolledBackIssueMetadata =
  defaultMetadataService.cleanupRolledBackIssueMetadata;
export const claimUnboundUploadForDeletion =
  defaultMetadataService.claimUnboundUploadForDeletion;
export const releaseUploadDeletionClaim =
  defaultMetadataService.releaseUploadDeletionClaim;
export const finalizeDeleteUploadMetadata =
  defaultMetadataService.finalizeDeleteUploadMetadata;
export const isImageReferencedByAnyIssue =
  defaultMetadataService.isImageReferencedByAnyIssue;
export const cleanupExpiredUploads =
  defaultMetadataService.cleanupExpiredUploads;
