import { Router } from 'express';
import * as studentController from '../controllers/student.controller.js';
import { authenticate, requireRole } from '../middlewares/auth.middleware.js';
import { createRateLimiters } from '../middlewares/rateLimit.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { USER_ROLES } from '../utils/constants.js';
import {
  createIssueSchema,
  issueIdParamSchema,
  listMyIssuesQuerySchema,
  listRoomsQuerySchema,
  roomIdParamSchema,
} from '../validators/student.validator.js';

export function createStudentRouter(rateLimiters = createRateLimiters()) {
  const router = Router();

  router.use(authenticate);

  router.get(
    '/work-types',
    rateLimiters.generalApi,
    requireRole(USER_ROLES.STUDENT, USER_ROLES.WORKER, USER_ROLES.ADMIN),
    studentController.listWorkTypes
  );

  router.get(
    '/rooms',
    rateLimiters.generalApi,
    requireRole(USER_ROLES.STUDENT, USER_ROLES.ADMIN),
    validate({ query: listRoomsQuerySchema }),
    studentController.listRooms
  );

  router.get(
    '/rooms/:roomId/workers',
    rateLimiters.generalApi,
    requireRole(USER_ROLES.STUDENT, USER_ROLES.ADMIN),
    validate({ params: roomIdParamSchema }),
    studentController.getRoomWorkers
  );

  router.post(
    '/issues',
    requireRole(USER_ROLES.STUDENT),
    rateLimiters.issueCreate,
    validate({ body: createIssueSchema }),
    studentController.createIssue
  );

  router.get(
    '/issues/my/dashboard',
    rateLimiters.generalApi,
    requireRole(USER_ROLES.STUDENT),
    studentController.getDashboard
  );

  router.get(
    '/issues/my',
    rateLimiters.generalApi,
    requireRole(USER_ROLES.STUDENT),
    validate({ query: listMyIssuesQuerySchema }),
    studentController.listMyIssues
  );

  router.get(
    '/issues/:issueId',
    rateLimiters.generalApi,
    requireRole(USER_ROLES.STUDENT),
    validate({ params: issueIdParamSchema }),
    studentController.getIssueById
  );

  router.get(
    '/issues/:issueId/history',
    rateLimiters.generalApi,
    requireRole(USER_ROLES.STUDENT),
    validate({ params: issueIdParamSchema }),
    studentController.getIssueHistory
  );

  router.delete(
    '/issues/:issueId',
    rateLimiters.generalApi,
    requireRole(USER_ROLES.STUDENT),
    validate({ params: issueIdParamSchema }),
    studentController.deleteIssue
  );

  return router;
}

export default createStudentRouter();
