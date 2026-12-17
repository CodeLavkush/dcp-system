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
import {
  errorHandler,
  notFoundHandler,
} from './middlewares/error.middleware.js';
import { healthCheckHandler } from './routes/health.routes.js';
import apiRouter from './routes/index.js';
import { USER_ROLES } from './utils/constants.js';
import logger from './utils/logger.js';

export function createApp(options = {}) {
  const app = express();

  app.locals.services = options.services || {};
  app.set('trust proxy', 1);

  const corsOrigin = env.CORS_ORIGINS.includes('*')
    ? true
    : (origin, callback) => {
        if (!origin || env.CORS_ORIGINS.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      };

  app.use(
    cors({
      origin: corsOrigin,
      credentials: true,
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
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  if (env.NODE_ENV === 'development') {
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
  const swaggerAccess = options.swaggerAccess || env.SWAGGER_ACCESS;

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
        },
      })
    );
  }

  app.use('/api/v1', apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;
