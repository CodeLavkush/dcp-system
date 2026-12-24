import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { createRateLimiters } from '../middlewares/rateLimit.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import {
  adminLoginSchema,
  emailPasswordLoginSchema,
  studentRegisterSchema,
} from '../validators/auth.validator.js';

export function createAuthRouter(rateLimiters = createRateLimiters()) {
  const router = Router();

  router.post(
    '/student/register',
    rateLimiters.studentRegister,
    validate({ body: studentRegisterSchema }),
    authController.registerStudent
  );

  router.post(
    '/student/login',
    rateLimiters.studentLogin,
    validate({ body: emailPasswordLoginSchema }),
    authController.loginStudent
  );

  router.post(
    '/worker/login',
    rateLimiters.workerLogin,
    validate({ body: emailPasswordLoginSchema }),
    authController.loginWorker
  );

  router.post(
    '/admin/login',
    rateLimiters.adminLogin,
    validate({ body: adminLoginSchema }),
    authController.loginAdmin
  );

  router.post(
    '/logout',
    authenticate,
    rateLimiters.generalApi,
    authController.logout
  );
  router.get(
    '/me',
    authenticate,
    rateLimiters.generalApi,
    authController.getMe
  );

  return router;
}

export default createAuthRouter();
