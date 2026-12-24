import { ipKeyGenerator, MemoryStore, rateLimit } from 'express-rate-limit';
import env from '../config/env.js';
import { getRedisClient, isRedisReady } from '../config/redis.js';
import logger from '../utils/logger.js';

const REDIS_INCREMENT_LUA = `
local hits = redis.call('INCR', KEYS[1])
local pttl = redis.call('PTTL', KEYS[1])
if hits == 1 or pttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return { hits, pttl }
`;

/**
 * Rate-limit store backed by Redis in connected environments with a safe
 * in-memory fallback when Redis is unavailable (e.g. local dev/tests).
 */
export class RedisWithMemoryFallbackStore {
  constructor({
    prefix = 'dcp:rl:',
    getRedis = getRedisClient,
    checkRedisReady = isRedisReady,
  } = {}) {
    this.prefix = prefix;
    this.getRedis = getRedis;
    this.checkRedisReady = checkRedisReady;
    this.memoryStore = new MemoryStore();
    this.windowMs = 15 * 60 * 1000;
    this.localKeys = false;
    this.lastRedisWarnAt = 0;
  }

  init(options) {
    this.windowMs = options.windowMs;
    this.memoryStore.init(options);
  }

  fullKey(key) {
    return `${this.prefix}${key}`;
  }

  warnFallback(operation, err) {
    const now = Date.now();
    if (now - this.lastRedisWarnAt > 30000) {
      this.lastRedisWarnAt = now;
      logger.warn('Rate limiter Redis operation failed; using MemoryStore fallback', {
        prefix: this.prefix,
        operation,
        error: err?.message,
      });
    }
  }

  async get(key) {
    if (this.checkRedisReady()) {
      try {
        const client = this.getRedis();
        const redisKey = this.fullKey(key);
        const [rawHits, pttl] = await Promise.all([
          client.get(redisKey),
          client.pTTL(redisKey),
        ]);
        if (rawHits === null || rawHits === undefined) {
          return undefined;
        }
        const totalHits = Number(rawHits);
        const ttlMs = Number(pttl) > 0 ? Number(pttl) : this.windowMs;
        return {
          totalHits,
          resetTime: new Date(Date.now() + ttlMs),
        };
      } catch (err) {
        this.warnFallback('get', err);
      }
    }
    return this.memoryStore.get(key);
  }

  async increment(key) {
    if (this.checkRedisReady()) {
      try {
        const client = this.getRedis();
        const redisKey = this.fullKey(key);
        const res = await client.eval(REDIS_INCREMENT_LUA, {
          keys: [redisKey],
          arguments: [String(this.windowMs)],
        });
        const totalHits = Number(Array.isArray(res) ? res[0] : res);
        const rawPttl = Array.isArray(res) ? Number(res[1]) : this.windowMs;
        const ttlMs = rawPttl > 0 ? rawPttl : this.windowMs;
        return {
          totalHits,
          resetTime: new Date(Date.now() + ttlMs),
        };
      } catch (err) {
        this.warnFallback('increment', err);
      }
    }
    return this.memoryStore.increment(key);
  }

  async decrement(key) {
    if (this.checkRedisReady()) {
      try {
        const client = this.getRedis();
        const redisKey = this.fullKey(key);
        const remaining = await client.decr(redisKey);
        if (Number(remaining) <= 0) {
          await client.del(redisKey);
        }
        return;
      } catch (err) {
        this.warnFallback('decrement', err);
      }
    }
    await this.memoryStore.decrement(key);
  }

  async resetKey(key) {
    if (this.checkRedisReady()) {
      try {
        const client = this.getRedis();
        await client.del(this.fullKey(key));
      } catch (err) {
        this.warnFallback('resetKey', err);
      }
    }
    await this.memoryStore.resetKey(key);
  }

  async resetAll() {
    await this.memoryStore.resetAll();
  }

  shutdown() {
    if (typeof this.memoryStore.shutdown === 'function') {
      this.memoryStore.shutdown();
    }
  }
}

export function safeIpKey(req) {
  const rawIp = req.ip || req.socket?.remoteAddress || '127.0.0.1';
  return ipKeyGenerator(rawIp);
}

function userOrIpKey(req) {
  if (req.user?.id) {
    return `user:${req.user.role || 'AUTH'}:${req.user.id}`;
  }
  return `ip:${safeIpKey(req)}`;
}

function buildLimiter({
  prefix,
  windowMs,
  limit,
  message,
  keyGenerator,
  skip,
  storeOptions,
}) {
  const store = new RedisWithMemoryFallbackStore({
    prefix,
    ...storeOptions,
  });

  const middleware = rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    store,
    keyGenerator,
    skip,
    validate: {
      xForwardedForHeader: false,
      trustProxy: true,
      unsharedStore: true,
      keyGeneratorIpFallback: true,
    },
    handler: (_req, res) =>
      res.status(429).json({
        success: false,
        message,
      }),
  });

  middleware._dcpStore = store;
  return middleware;
}

/**
 * Create an isolated set of rate-limiting middlewares for an application instance.
 */
export function createRateLimiters(appEnv = env, options = {}) {
  const windowMs = options.windowMs ?? appEnv.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000;
  const storeOptions = options.storeOptions || {};

  const studentRegister = buildLimiter({
    prefix: 'dcp:rl:auth:student-register:',
    windowMs,
    limit: options.studentRegisterMax ?? appEnv.RATE_LIMIT_AUTH_MAX ?? 20,
    message: 'Too many registration attempts, please try again later',
    keyGenerator: (req) => `ip:${safeIpKey(req)}`,
    storeOptions,
  });

  const studentLogin = buildLimiter({
    prefix: 'dcp:rl:auth:student-login:',
    windowMs,
    limit: options.studentLoginMax ?? appEnv.RATE_LIMIT_AUTH_MAX ?? 20,
    message: 'Too many student login attempts, please try again later',
    keyGenerator: (req) => {
      const email =
        typeof req.body?.email === 'string'
          ? req.body.email.trim().toLowerCase()
          : '';
      return email
        ? `ip:${safeIpKey(req)}:email:${email}`
        : `ip:${safeIpKey(req)}`;
    },
    storeOptions,
  });

  const workerLogin = buildLimiter({
    prefix: 'dcp:rl:auth:worker-login:',
    windowMs,
    limit: options.workerLoginMax ?? appEnv.RATE_LIMIT_AUTH_MAX ?? 20,
    message: 'Too many worker login attempts, please try again later',
    keyGenerator: (req) => {
      const email =
        typeof req.body?.email === 'string'
          ? req.body.email.trim().toLowerCase()
          : '';
      return email
        ? `ip:${safeIpKey(req)}:email:${email}`
        : `ip:${safeIpKey(req)}`;
    },
    storeOptions,
  });

  const adminLogin = buildLimiter({
    prefix: 'dcp:rl:auth:admin-login:',
    windowMs,
    limit: options.adminLoginMax ?? appEnv.RATE_LIMIT_ADMIN_AUTH_MAX ?? 10,
    message: 'Too many admin authentication attempts, please try again later',
    keyGenerator: (req) => {
      const adminId =
        typeof req.body?.adminId === 'string' ? req.body.adminId.trim() : '';
      return adminId
        ? `ip:${safeIpKey(req)}:admin:${adminId}`
        : `ip:${safeIpKey(req)}`;
    },
    storeOptions,
  });

  const issueUpload = buildLimiter({
    prefix: 'dcp:rl:uploads:issues:',
    windowMs,
    limit: options.uploadMax ?? appEnv.RATE_LIMIT_UPLOAD_MAX ?? 20,
    message: 'Too many image upload requests, please try again later',
    keyGenerator: (req) => userOrIpKey(req),
    storeOptions,
  });

  const issueUploadDelete = buildLimiter({
    prefix: 'dcp:rl:uploads:delete:',
    windowMs,
    limit:
      options.uploadDeleteMax ?? appEnv.RATE_LIMIT_UPLOAD_DELETE_MAX ?? 30,
    message: 'Too many image deletion requests, please try again later',
    keyGenerator: (req) => userOrIpKey(req),
    storeOptions,
  });

  const issueCreate = buildLimiter({
    prefix: 'dcp:rl:issues:create:',
    windowMs,
    limit: options.issueCreateMax ?? appEnv.RATE_LIMIT_ISSUE_CREATE_MAX ?? 30,
    message: 'Too many complaint submissions, please try again later',
    keyGenerator: (req) => userOrIpKey(req),
    storeOptions,
  });

  const skipHealthCheck = (req) =>
    req.path === '/health' ||
    req.path.startsWith('/health/') ||
    req.originalUrl === '/api/v1/health' ||
    req.originalUrl.startsWith('/api/v1/health?');

  const generalApi = buildLimiter({
    prefix: 'dcp:rl:api:general:',
    windowMs,
    limit: options.generalApiMax ?? appEnv.RATE_LIMIT_API_MAX ?? 200,
    message: 'Too many API requests, please try again later',
    keyGenerator: (req) => userOrIpKey(req),
    skip: skipHealthCheck,
    storeOptions,
  });

  const unauthenticatedApi = buildLimiter({
    prefix: 'dcp:rl:api:unauth:',
    windowMs,
    limit: options.unauthenticatedApiMax ?? options.generalApiMax ?? appEnv.RATE_LIMIT_API_MAX ?? 200,
    message: 'Too many API requests, please try again later',
    keyGenerator: (req) => `ip:${safeIpKey(req)}`,
    skip: skipHealthCheck,
    storeOptions,
  });

  return {
    studentRegister,
    studentLogin,
    workerLogin,
    adminLogin,
    issueUpload,
    issueUploadDelete,
    issueCreate,
    generalApi,
    unauthenticatedApi,
    async resetAll() {
      await Promise.all([
        studentRegister._dcpStore.resetAll(),
        studentLogin._dcpStore.resetAll(),
        workerLogin._dcpStore.resetAll(),
        adminLogin._dcpStore.resetAll(),
        issueUpload._dcpStore.resetAll(),
        issueUploadDelete._dcpStore.resetAll(),
        issueCreate._dcpStore.resetAll(),
        generalApi._dcpStore.resetAll(),
        unauthenticatedApi._dcpStore.resetAll(),
      ]);
    },
  };
}
