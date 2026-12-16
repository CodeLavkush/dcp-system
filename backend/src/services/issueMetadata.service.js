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

function defaultMetadata() {
  return {
    workflowState: null,
    image: null,
    rejectionReason: null,
    rejectedByWorkerId: null,
    adminRejectionReason: null,
    progressNote: null,
    resolutionNote: null,
    escalation: {
      middleSent: false,
      middleSentAt: null,
      topSent: false,
      topSentAt: null,
    },
    updatedAt: null,
  };
}

function mergeMetadata(existing, patch) {
  const base = existing || defaultMetadata();
  return {
    ...base,
    ...patch,
    escalation: {
      ...base.escalation,
      ...(patch.escalation || {}),
    },
    updatedAt: new Date().toISOString(),
  };
}

export async function getIssueMetadata(issueId) {
  if (isRedisReady()) {
    try {
      const raw = await getRedisClient().get(metaKey(issueId));
      if (raw) {
        return mergeMetadata(defaultMetadata(), JSON.parse(raw));
      }
    } catch (err) {
      logger.warn('Redis getIssueMetadata failed; using memory fallback', {
        issueId,
        error: err.message,
      });
    }
  }
  return memoryMeta.get(issueId) || null;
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
          result.set(id, mergeMetadata(defaultMetadata(), JSON.parse(values[idx])));
        } else if (memoryMeta.has(id)) {
          result.set(id, memoryMeta.get(id));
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
      result.set(id, memoryMeta.get(id));
    }
  }
  return result;
}

export async function updateIssueMetadata(issueId, patch) {
  const existing = await getIssueMetadata(issueId);
  const next = mergeMetadata(existing, patch);
  memoryMeta.set(issueId, next);

  if (isRedisReady()) {
    try {
      await getRedisClient().set(metaKey(issueId), JSON.stringify(next));
    } catch (err) {
      logger.warn('Redis updateIssueMetadata failed; retained in memory', {
        issueId,
        error: err.message,
      });
    }
  }

  return next;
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

  const list = memoryHistory.get(issueId) || [];
  list.push(entry);
  memoryHistory.set(issueId, list);

  if (isRedisReady()) {
    try {
      await getRedisClient().rPush(historyKey(issueId), JSON.stringify(entry));
    } catch (err) {
      logger.warn('Redis appendHistoryEvent failed; retained in memory', {
        issueId,
        error: err.message,
      });
    }
  }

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
        memoryEscalationLocks.add(lockId);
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
