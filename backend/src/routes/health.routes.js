import { Router } from 'express';
import { prisma } from '../db/index.js';
import { checkRedisHealth } from '../config/redis.js';

const router = Router();

export async function healthCheckHandler(req, res) {
  const customHealth = req.app?.locals?.services?.healthCheck;
  if (customHealth) {
    const result = await customHealth();
    return res.status(result.statusCode || 200).json(result.body);
  }

  let dbStatus = 'down';
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbStatus = 'up';
  } catch {
    dbStatus = 'down';
  }

  const redisHealth = await checkRedisHealth();
  const isHealthy = dbStatus === 'up';

  return res.status(isHealthy ? 200 : 503).json({
    success: isHealthy,
    message: isHealthy ? 'Service healthy' : 'Service degraded',
    data: {
      status: isHealthy ? 'ok' : 'degraded',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      dependencies: {
        postgres: dbStatus,
        redis: redisHealth.status,
      },
    },
  });
}

router.get('/', healthCheckHandler);

export default router;
