import { Router } from 'express';
import { createAuthRouter } from './auth.routes.js';
import { createStudentRouter } from './student.routes.js';
import { createWorkerRouter } from './worker.routes.js';
import { createAdminRouter } from './admin.routes.js';
import { createUploadRouter } from './upload.routes.js';
import healthRoutes from './health.routes.js';
import { createRateLimiters } from '../middlewares/rateLimit.middleware.js';

export function createApiRouter(rateLimiters = createRateLimiters()) {
  const apiRouter = Router();

  // Health checks stay exempt from API rate limiting.
  apiRouter.use('/health', healthRoutes);

  apiRouter.use('/auth', createAuthRouter(rateLimiters));
  apiRouter.use('/worker', createWorkerRouter(rateLimiters));
  apiRouter.use('/admin', createAdminRouter(rateLimiters));
  apiRouter.use('/uploads', createUploadRouter(rateLimiters));
  apiRouter.use('/', createStudentRouter(rateLimiters));

  // Unmatched routes under /api/v1 still receive IP-based rate limiting.
  apiRouter.use(rateLimiters.unauthenticatedApi);

  // Apply IP rate limiting when authentication fails (no req.user), preventing 401/JWT floods without double-counting authenticated users.
  apiRouter.use((err, req, res, next) => {
    if (!req.user && err?.statusCode === 401) {
      return rateLimiters.unauthenticatedApi(req, res, (rlErr) =>
        next(rlErr || err)
      );
    }
    return next(err);
  });

  return apiRouter;
}

export default createApiRouter();
