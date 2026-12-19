import { Router } from 'express';
import * as studentController from '../controllers/student.controller.js';
import { authenticate, requireRole } from '../middlewares/auth.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { USER_ROLES } from '../utils/constants.js';
import {
  createIssueSchema,
  issueIdParamSchema,
  listMyIssuesQuerySchema,
  listRoomsQuerySchema,
  roomIdParamSchema,
} from '../validators/student.validator.js';

const router = Router();

router.use(authenticate);

router.get(
  '/rooms',
  requireRole(USER_ROLES.STUDENT, USER_ROLES.ADMIN),
  validate({ query: listRoomsQuerySchema }),
  studentController.listRooms
);

router.get(
  '/rooms/:roomId/workers',
  requireRole(USER_ROLES.STUDENT, USER_ROLES.ADMIN),
  validate({ params: roomIdParamSchema }),
  studentController.getRoomWorkers
);

router.post(
  '/issues',
  requireRole(USER_ROLES.STUDENT),
  validate({ body: createIssueSchema }),
  studentController.createIssue
);

router.get(
  '/issues/my/dashboard',
  requireRole(USER_ROLES.STUDENT),
  studentController.getDashboard
);

router.get(
  '/issues/my',
  requireRole(USER_ROLES.STUDENT),
  validate({ query: listMyIssuesQuerySchema }),
  studentController.listMyIssues
);

router.get(
  '/issues/:issueId',
  requireRole(USER_ROLES.STUDENT),
  validate({ params: issueIdParamSchema }),
  studentController.getIssueById
);

router.get(
  '/issues/:issueId/history',
  requireRole(USER_ROLES.STUDENT),
  validate({ params: issueIdParamSchema }),
  studentController.getIssueHistory
);

router.delete(
  '/issues/:issueId',
  requireRole(USER_ROLES.STUDENT),
  validate({ params: issueIdParamSchema }),
  studentController.deleteIssue
);

export default router;
