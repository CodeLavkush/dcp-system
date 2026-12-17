import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import env from '../config/env.js';
import * as authController from '../controllers/auth.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import {
  adminLoginSchema,
  emailPasswordLoginSchema,
  studentRegisterSchema,
} from '../validators/auth.validator.js';

const router = Router();

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test',
  message: {
    success: false,
    message: 'Too many authentication attempts, please try again later',
  },
});

const adminAuthRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test',
  message: {
    success: false,
    message: 'Too many admin authentication attempts, please try again later',
  },
});

router.post(
  '/student/register',
  authRateLimiter,
  validate({ body: studentRegisterSchema }),
  authController.registerStudent
);

router.post(
  '/student/login',
  authRateLimiter,
  validate({ body: emailPasswordLoginSchema }),
  authController.loginStudent
);

router.post(
  '/worker/login',
  authRateLimiter,
  validate({ body: emailPasswordLoginSchema }),
  authController.loginWorker
);

router.post(
  '/admin/login',
  adminAuthRateLimiter,
  validate({ body: adminLoginSchema }),
  authController.loginAdmin
);

router.post('/logout', authenticate, authController.logout);
router.get('/me', authenticate, authController.getMe);

export default router;
