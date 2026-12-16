import { getRedisClient, isRedisReady } from '../config/redis.js';
import logger from '../utils/logger.js';

const KEY_PREFIX = 'dcp:auth:revoked:';
const memoryBlacklist = new Map();

function pruneExpiredMemoryTokens() {
  const now = Date.now();
  for (const [jti, expiresAt] of memoryBlacklist.entries()) {
    if (expiresAt <= now) {
      memoryBlacklist.delete(jti);
    }
  }
}

export async function revokeToken(jti, ttlSeconds) {
  if (!jti || ttlSeconds <= 0) {
    return;
  }

  memoryBlacklist.set(jti, Date.now() + ttlSeconds * 1000);
  pruneExpiredMemoryTokens();

  if (isRedisReady()) {
    try {
      const client = getRedisClient();
      await client.set(`${KEY_PREFIX}${jti}`, '1', { EX: ttlSeconds });
    } catch (err) {
      logger.warn('Failed to persist revoked token to Redis', {
        error: err.message,
      });
    }
  }
}

export async function isTokenRevoked(jti) {
  if (!jti) {
    return false;
  }

  pruneExpiredMemoryTokens();
  if (memoryBlacklist.has(jti)) {
    return true;
  }

  if (isRedisReady()) {
    try {
      const client = getRedisClient();
      const result = await client.get(`${KEY_PREFIX}${jti}`);
      return result === '1';
    } catch (err) {
      logger.warn('Failed to check token revocation in Redis', {
        error: err.message,
      });
    }
  }

  return false;
}

export function clearMemoryBlacklist() {
  memoryBlacklist.clear();
}
