import crypto from 'node:crypto';
import { getRedisClient, isRedisReady } from '../config/redis.js';
import logger from '../utils/logger.js';

const metaKey = (issueId) => `dcp:issue:${issueId}:meta`;
const historyKey = (issueId) => `dcp:issue:${issueId}:history`;
const escalationLockKey = (issueId, level) =>
  `dcp:issue:${issueId}:escalated:${String(level).toLowerCase()}`;

// Fallback in-memory stores for unit/integration tests or when Redis is unavailable.
const memoryMeta = new Map();
const memoryHistory = new Map();
const memoryEscalationLocks = new Set();

const ATOMIC_META_MERGE_LUA = `
local raw = redis.call('GET', KEYS[1])
local base = raw and cjson.decode(raw) or cjson.decode(ARGV[3])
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
local encoded = cjson.encode(base)
redis.call('SET', KEYS[1], encoded)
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

export async function getIssueMetadata(issueId) {
  if (isRedisReady()) {
    try {
      const raw = await getRedisClient().get(metaKey(issueId));
      if (raw) {
        return hydrateMetadata(JSON.parse(raw));
      }
    } catch (err) {
      logger.warn('Redis getIssueMetadata failed; using memory fallback', {
        issueId,
        error: err.message,
      });
    }
  }
  return hydrateMetadata(memoryMeta.get(issueId) || null);
}

export async function getManyIssueMetadata(issueIds) {
  const result = new Map();
  if (!Array.isArray(issueIds) || issueIds.length === 0) {
    return result;
  }

  if (isRedisReady()) {
    try {
      const keys = issueIds.map((id) => metaKey(id));
      const values = await getRedisClient().mGet(keys);
      issueIds.forEach((id, idx) => {
        if (values[idx]) {
          const parsed = hydrateMetadata(JSON.parse(values[idx]));
          if (parsed) {
            result.set(id, parsed);
          }
        } else if (memoryMeta.has(id)) {
          const cached = hydrateMetadata(memoryMeta.get(id));
          if (cached) {
            result.set(id, cached);
          }
        }
      });
      return result;
    } catch (err) {
      logger.warn('Redis getManyIssueMetadata failed; using memory fallback', {
        error: err.message,
      });
    }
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

export async function updateIssueMetadata(issueId, patch) {
  const nowIso = new Date().toISOString();

  if (isRedisReady()) {
    try {
      const encoded = await getRedisClient().eval(ATOMIC_META_MERGE_LUA, {
        keys: [metaKey(issueId)],
        arguments: [
          JSON.stringify(patch),
          nowIso,
          JSON.stringify(defaultMetadata()),
        ],
      });
      memoryMeta.delete(issueId);
      return hydrateMetadata(JSON.parse(encoded));
    } catch (err) {
      logger.warn('Redis updateIssueMetadata failed; retained in memory', {
        issueId,
        error: err.message,
      });
    }
  }

  const existing = memoryMeta.get(issueId) || null;
  const next = mergeMetadata(existing, patch, nowIso);
  memoryMeta.set(issueId, next);
  return hydrateMetadata(next);
}

export async function appendHistoryEvent(issueId, event) {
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

  if (isRedisReady()) {
    try {
      await getRedisClient().rPush(historyKey(issueId), JSON.stringify(entry));
      memoryHistory.delete(issueId);
      return entry;
    } catch (err) {
      logger.warn('Redis appendHistoryEvent failed; retained in memory', {
        issueId,
        error: err.message,
      });
    }
  }

  const list = memoryHistory.get(issueId) || [];
  list.push(entry);
  memoryHistory.set(issueId, list);
  return entry;
}

export async function getIssueHistory(issueId) {
  if (isRedisReady()) {
    try {
      const items = await getRedisClient().lRange(historyKey(issueId), 0, -1);
      if (items && items.length > 0) {
        return items.map((item) => JSON.parse(item));
      }
    } catch (err) {
      logger.warn('Redis getIssueHistory failed; using memory fallback', {
        issueId,
        error: err.message,
      });
    }
  }
  return memoryHistory.get(issueId) || [];
}

/**
 * Atomically claim an escalation level for an issue so a level is never emailed twice.
 * @param {string} issueId
 * @param {'MIDDLE' | 'TOP'} level
 * @returns {Promise<boolean>} true if claimed by caller, false if already claimed/sent
 */
export async function claimEscalationLevel(issueId, level) {
  const lockId = escalationLockKey(issueId, level);

  if (isRedisReady()) {
    try {
      const res = await getRedisClient().set(lockId, '1', { NX: true });
      if (res === 'OK') {
        memoryEscalationLocks.delete(lockId);
        return true;
      }
      return false;
    } catch (err) {
      logger.warn('Redis claimEscalationLevel failed; falling back to memory', {
        issueId,
        level,
        error: err.message,
      });
    }
  }

  if (memoryEscalationLocks.has(lockId)) {
    return false;
  }
  memoryEscalationLocks.add(lockId);
  return true;
}

export async function releaseEscalationClaim(issueId, level) {
  const lockId = escalationLockKey(issueId, level);
  memoryEscalationLocks.delete(lockId);

  if (isRedisReady()) {
    try {
      await getRedisClient().del(lockId);
    } catch (err) {
      logger.warn('Redis releaseEscalationClaim failed', {
        issueId,
        level,
        error: err.message,
      });
    }
  }
}

export async function markEscalationCompleted(issueId, level, recipientEmail) {
  const timestamp = new Date().toISOString();
  const patch =
    level === 'MIDDLE'
      ? { escalation: { middleSent: true, middleSentAt: timestamp } }
      : { escalation: { topSent: true, topSentAt: timestamp } };

  await updateIssueMetadata(issueId, patch);
  await appendHistoryEvent(issueId, {
    type: level === 'MIDDLE' ? 'ESCALATED_MIDDLE' : 'ESCALATED_TOP',
    actorRole: 'SYSTEM',
    message: `Issue escalated to ${level.toLowerCase()}-level authority (${recipientEmail})`,
    details: { level, recipientEmail },
  });
}

export function clearMemoryIssueMetadata() {
  memoryMeta.clear();
  memoryHistory.clear();
  memoryEscalationLocks.clear();
}
