import { createClient } from 'redis';
import env from './env.js';
import logger from '../utils/logger.js';
import {
  extractRedisPassword,
  resolveRedisUrl,
} from '../utils/redisUrl.js';

let redisClient = null;
let redisConnectPromise = null;
let redisReady = false;

/**
 * Parse REDIS_URL (with optional REDIS_PASSWORD) into plain BullMQ / ioredis options.
 * @param {string} redisUrl
 * @param {string} [redisPassword]
 */
export function getBullMQConnectionOptions(
  redisUrl = env.REDIS_URL,
  redisPassword = env.REDIS_PASSWORD
) {
  const resolvedUrl = resolveRedisUrl({ redisUrl, redisPassword });
  const url = new URL(resolvedUrl);
  const dbPath =
    url.pathname && url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0;

  return {
    host: url.hostname || '127.0.0.1',
    port: url.port ? Number(url.port) : 6379,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(Number.isInteger(dbPath) && dbPath > 0 ? { db: dbPath } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}

export function getRedisClient() {
  if (!redisClient) {
    const resolvedUrl = resolveRedisUrl({
      redisUrl: env.REDIS_URL,
      redisPassword: env.REDIS_PASSWORD,
    });
    const password = extractRedisPassword(resolvedUrl) || env.REDIS_PASSWORD;

    redisClient = createClient({
      url: resolvedUrl,
      ...(password ? { password } : {}),
      socket: {
        reconnectStrategy(retries) {
          if (env.NODE_ENV === 'test') {
            return false;
          }
          return Math.min(retries * 200, 5000);
        },
      },
    });

    redisClient.on('ready', () => {
      redisReady = true;
      logger.info('Redis client ready');
    });

    redisClient.on('reconnecting', () => {
      redisReady = false;
    });

    redisClient.on('end', () => {
      redisReady = false;
    });

    redisClient.on('error', (err) => {
      redisReady = false;
      logger.warn('Redis client error', { error: err.message });
    });
  }
  return redisClient;
}

export async function connectRedis() {
  const client = getRedisClient();
  if (client.isOpen) {
    return client;
  }
  if (!redisConnectPromise) {
    redisConnectPromise = client
      .connect()
      .then(() => {
        redisReady = true;
        return client;
      })
      .catch((err) => {
        redisReady = false;
        redisConnectPromise = null;
        throw err;
      });
  }
  return redisConnectPromise;
}

export async function disconnectRedis() {
  redisConnectPromise = null;
  redisReady = false;
  if (redisClient && redisClient.isOpen) {
    await redisClient.quit();
  }
}

export function isRedisReady() {
  return Boolean(
    redisClient &&
      redisClient.isOpen &&
      (redisClient.isReady ?? true) &&
      redisReady
  );
}

export async function checkRedisHealth() {
  if (!isRedisReady()) {
    return { status: 'down' };
  }
  try {
    const pong = await redisClient.ping();
    return { status: pong === 'PONG' ? 'up' : 'degraded' };
  } catch (err) {
    return { status: 'down', error: err.message };
  }
}
