import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import env from './config/env.js';
import buildOpenApiSpec from './docs/swagger.js';
import {
  authenticate,
  requireRole,
} from './middlewares/auth.middleware.js';
import { createCsrfMiddleware } from './middlewares/csrf.middleware.js';
import {
  errorHandler,
  notFoundHandler,
} from './middlewares/error.middleware.js';
import { createRateLimiters } from './middlewares/rateLimit.middleware.js';
import { healthCheckHandler } from './routes/health.routes.js';
import { createApiRouter } from './routes/index.js';
import { USER_ROLES } from './utils/constants.js';
import logger from './utils/logger.js';

export function createApp(options = {}) {
  const app = express();
  const appEnv = options.env || env;
  const rateLimiters =
    options.rateLimiters ||
    createRateLimiters(appEnv, options.rateLimitOptions || {});

  app.locals.env = appEnv;
  app.locals.services = options.services || {};
  app.locals.rateLimiters = rateLimiters;
  app.set('trust proxy', appEnv.TRUST_PROXY ?? false);

  const allowedOrigins = new Set();
  for (const rawOrigin of appEnv.CORS_ORIGINS || []) {
    if (!rawOrigin || rawOrigin === '*') {
      continue;
    }
    try {
      allowedOrigins.add(new URL(rawOrigin).origin);
    } catch {
      // Ignore malformed origin entries cleanly
    }
  }

  const corsOrigin = (origin, callback) => {
    if (!origin) {
      return callback(null, false);
    }
    try {
      const normalized = new URL(origin).origin;
      return callback(
        null,
        normalized !== 'null' && allowedOrigins.has(normalized)
      );
    } catch {
      return callback(null, false);
    }
  };

  app.use(
    cors({
      origin: corsOrigin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    })
  );

  // Allow Swagger UI assets while keeping strict security headers on API routes.
  const apiHelmet = helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });
  const docsHelmet = helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  app.use((req, res, next) => {
    if (req.path.startsWith('/api-docs')) {
      return docsHelmet(req, res, next);
    }
    return apiHelmet(req, res, next);
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  if (appEnv.NODE_ENV === 'development') {
    app.use((req, res, next) => {
      const start = Date.now();
      res.on('finish', () => {
        logger.debug('HTTP request', {
          method: req.method,
          path: req.originalUrl,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
        });
      });
      next();
    });
  }

  const openApiSpec = buildOpenApiSpec();
  const swaggerAccess = options.swaggerAccess || appEnv.SWAGGER_ACCESS;

  app.get('/health', healthCheckHandler);
  if (swaggerAccess !== 'disabled') {
    const docsGuards =
      swaggerAccess === 'admin'
        ? [authenticate, requireRole(USER_ROLES.ADMIN)]
        : [];

    app.get('/api-docs.json', ...docsGuards, (_req, res) =>
      res.status(200).json(openApiSpec)
    );
    app.use(
      '/api-docs',
      ...docsGuards,
      swaggerUi.serve,
      swaggerUi.setup(openApiSpec, {
        explorer: true,
        customSiteTitle: 'DCP API Documentation',
        swaggerOptions: {
          persistAuthorization: true,
          requestInterceptor: (req) => {
            req.headers = req.headers || {};
            req.headers['X-Requested-With'] = 'XMLHttpRequest';
            return req;
          },
        },
      })
    );
  }

  const apiRouter = createApiRouter(rateLimiters);
  app.use('/api/v1', createCsrfMiddleware(appEnv), apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;
