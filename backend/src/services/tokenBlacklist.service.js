import env from '../config/env.js';
import { getRedisClient, isRedisReady } from '../config/redis.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';

const KEY_PREFIX = 'dcp:auth:revoked:';
const USER_REVOKED_BEFORE_PREFIX = 'dcp:auth:revoked-before:';
const sharedMemoryBlacklist = new Map();
const sharedMemoryUserRevocations = new Map();

function pruneExpiredMemoryTokens(store) {
  const now = Date.now();
  for (const [jti, expiresAt] of store.entries()) {
    if (expiresAt <= now) {
      store.delete(jti);
    }
  }
}

function pruneExpiredUserRevocations(store) {
  const now = Date.now();
  for (const [userKey, entry] of store.entries()) {
    if (entry.expiresAt <= now) {
      store.delete(userKey);
    }
  }
}

export function createTokenBlacklistService(defaultOptions = {}) {
  const hasCustomDeps = Object.keys(defaultOptions).length > 0;
  const memoryStore =
    defaultOptions.memoryStore ||
    (hasCustomDeps ? new Map() : sharedMemoryBlacklist);
  const memoryUserRevocations =
    defaultOptions.memoryUserRevocations ||
    (hasCustomDeps ? new Map() : sharedMemoryUserRevocations);
  const defaultGetRedis = defaultOptions.getRedis || getRedisClient;
  const defaultCheckRedisReady = defaultOptions.checkRedisReady || isRedisReady;

  async function revokeToken(jti, ttlSeconds, options = {}) {
    if (!jti || ttlSeconds <= 0) {
      return;
    }

    const appEnv = options.env || defaultOptions.env || env;
    const isProduction = appEnv?.NODE_ENV === 'production';
    const ready = (options.checkRedisReady || defaultCheckRedisReady)();

    if (!ready) {
      if (isProduction) {
        logger.error('Refusing logout: Redis revocation store unavailable in production');
        throw new ApiError(
          503,
          'Authentication service temporarily unavailable; unable to revoke session'
        );
      }

      memoryStore.set(jti, Date.now() + ttlSeconds * 1000);
      pruneExpiredMemoryTokens(memoryStore);
      return;
    }

    const ttl = Math.max(1, Math.ceil(ttlSeconds));
    try {
      const client = (options.getRedis || defaultGetRedis)();
      await client.set(`${KEY_PREFIX}${jti}`, '1', { EX: ttl });
      if (!isProduction) {
        memoryStore.set(jti, Date.now() + ttl * 1000);
        pruneExpiredMemoryTokens(memoryStore);
      }
    } catch (err) {
      logger.error('Failed to persist revoked token to Redis', {
        error: err.message,
      });
      throw new ApiError(
        503,
        'Authentication service temporarily unavailable; unable to revoke session'
      );
    }
  }

  async function isTokenRevoked(jti, options = {}) {
    if (!jti) {
      return true;
    }

    const appEnv = options.env || defaultOptions.env || env;
    const isProduction = appEnv?.NODE_ENV === 'production';
    const ready = (options.checkRedisReady || defaultCheckRedisReady)();

    if (!ready) {
      if (isProduction) {
        logger.error(
          'Authentication rejected: Redis revocation store unavailable in production'
        );
        throw new ApiError(503, 'Authentication service temporarily unavailable');
      }

      pruneExpiredMemoryTokens(memoryStore);
      return memoryStore.has(jti);
    }

    try {
      const client = (options.getRedis || defaultGetRedis)();
      const result = await client.get(`${KEY_PREFIX}${jti}`);
      if (result === '1') {
        return true;
      }
      if (!isProduction) {
        pruneExpiredMemoryTokens(memoryStore);
        return memoryStore.has(jti);
      }
      return false;
    } catch (err) {
      logger.error('Failed to check token revocation in Redis', {
        error: err.message,
      });
      throw new ApiError(503, 'Authentication service temporarily unavailable');
    }
  }

  async function revokeUserSessionsBefore(
    role,
    userId,
    revokedAtMs = Date.now(),
    options = {}
  ) {
    if (!role || !userId) {
      return;
    }

    const appEnv = options.env || defaultOptions.env || env;
    const isProduction = appEnv?.NODE_ENV === 'production';
    const ready = (options.checkRedisReady || defaultCheckRedisReady)();
    const cutoffMs = Number.isFinite(Number(revokedAtMs))
      ? Math.floor(Number(revokedAtMs))
      : Date.now();
    const ttlSeconds = Math.max(
      60,
      Number(appEnv?.JWT_EXPIRES_SECONDS ?? env.JWT_EXPIRES_SECONDS ?? 86400) +
        300
    );
    const userKey = `${role}:${userId}`;

    if (!ready) {
      if (isProduction) {
        logger.error(
          'Refusing session invalidation: Redis revocation store unavailable in production'
        );
        throw new ApiError(
          503,
          'Authentication service temporarily unavailable; unable to invalidate user sessions'
        );
      }

      memoryUserRevocations.set(userKey, {
        cutoffMs,
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
      pruneExpiredUserRevocations(memoryUserRevocations);
      return;
    }

    try {
      const client = (options.getRedis || defaultGetRedis)();
      await client.set(`${USER_REVOKED_BEFORE_PREFIX}${userKey}`, String(cutoffMs), {
        EX: ttlSeconds,
      });
      if (!isProduction) {
        memoryUserRevocations.set(userKey, {
          cutoffMs,
          expiresAt: Date.now() + ttlSeconds * 1000,
        });
        pruneExpiredUserRevocations(memoryUserRevocations);
      }
    } catch (err) {
      logger.error('Failed to persist user session revocation cutoff in Redis', {
        userKey,
        error: err.message,
      });
      throw new ApiError(
        503,
        'Authentication service temporarily unavailable; unable to invalidate user sessions'
      );
    }
  }

  async function isUserSessionRevoked(
    role,
    userId,
    tokenIssuedMs,
    options = {}
  ) {
    if (!role || !userId) {
      return false;
    }

    const appEnv = options.env || defaultOptions.env || env;
    const isProduction = appEnv?.NODE_ENV === 'production';
    const ready = (options.checkRedisReady || defaultCheckRedisReady)();
    const issuedMs = Number.isFinite(Number(tokenIssuedMs))
      ? Number(tokenIssuedMs)
      : 0;
    const userKey = `${role}:${userId}`;

    if (!ready) {
      if (isProduction) {
        logger.error(
          'Authentication rejected: Redis user-session store unavailable in production'
        );
        throw new ApiError(503, 'Authentication service temporarily unavailable');
      }

      pruneExpiredUserRevocations(memoryUserRevocations);
      const entry = memoryUserRevocations.get(userKey);
      return Boolean(entry && issuedMs <= entry.cutoffMs);
    }

    try {
      const client = (options.getRedis || defaultGetRedis)();
      const raw = await client.get(`${USER_REVOKED_BEFORE_PREFIX}${userKey}`);
      if (raw !== null && raw !== undefined) {
        const cutoffMs = Number(raw);
        if (Number.isFinite(cutoffMs) && issuedMs <= cutoffMs) {
          return true;
        }
      }
      if (!isProduction) {
        pruneExpiredUserRevocations(memoryUserRevocations);
        const entry = memoryUserRevocations.get(userKey);
        return Boolean(entry && issuedMs <= entry.cutoffMs);
      }
      return false;
    } catch (err) {
      logger.error('Failed to check user session revocation in Redis', {
        userKey,
        error: err.message,
      });
      throw new ApiError(503, 'Authentication service temporarily unavailable');
    }
  }

  function clearMemoryBlacklist() {
    memoryStore.clear();
    memoryUserRevocations.clear();
  }

  return {
    revokeToken,
    isTokenRevoked,
    revokeUserSessionsBefore,
    isUserSessionRevoked,
    clearMemoryBlacklist,
  };
}

const defaultBlacklistService = createTokenBlacklistService();

export const revokeToken = defaultBlacklistService.revokeToken;
export const isTokenRevoked = defaultBlacklistService.isTokenRevoked;
export const revokeUserSessionsBefore =
  defaultBlacklistService.revokeUserSessionsBefore;
export const isUserSessionRevoked =
  defaultBlacklistService.isUserSessionRevoked;
export const clearMemoryBlacklist =
  defaultBlacklistService.clearMemoryBlacklist;
