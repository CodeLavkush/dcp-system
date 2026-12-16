import app from './app.js';
import env from './config/env.js';
import { connectRedis, disconnectRedis } from './config/redis.js';
import { connectDB, disconnectDB } from './db/index.js';
import { closeQueues } from './queues/index.js';
import logger from './utils/logger.js';
import { startWorkers, stopWorkers } from './workers/index.js';

let server = null;

async function bootstrap() {
  await connectDB();
  logger.info('PostgreSQL connected via Prisma');

  let redisConnected = false;
  try {
    await connectRedis();
    redisConnected = true;
  } catch (err) {
    logger.warn(
      'Redis connection unavailable at startup; BullMQ jobs and Redis persistence are degraded until Redis is running',
      { error: err.message }
    );
  }

  if (redisConnected && env.RUN_WORKERS_IN_PROCESS) {
    startWorkers();
  }

  server = app.listen(env.PORT, () => {
    logger.info(`DCP backend listening on port ${env.PORT}`, {
      env: env.NODE_ENV,
      swaggerUrl: `${env.APP_URL.replace(/\/+$/, '')}/api-docs`,
    });
  });
}

async function shutdown(signal) {
  logger.info(`Received ${signal}; shutting down gracefully`);
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await stopWorkers();
  await closeQueues();
  await disconnectRedis();
  await disconnectDB();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

bootstrap().catch((err) => {
  logger.error('Failed to start DCP backend', { error: err.message });
  process.exit(1);
});
