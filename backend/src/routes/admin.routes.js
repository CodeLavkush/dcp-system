import { Router } from 'express';
import * as adminController from '../controllers/admin.controller.js';
import { authenticate, requireRole } from '../middlewares/auth.middleware.js';
import { createRateLimiters } from '../middlewares/rateLimit.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { USER_ROLES } from '../utils/constants.js';
import {
  issueIdParamSchema,
  roomIdParamSchema,
} from '../validators/student.validator.js';
import {
  adminRejectIssueSchema,
  adminResolveIssueSchema,
  createRoomSchema,
  createWorkerSchema,
  createWorkTypeSchema,
  listAdminIssuesQuerySchema,
  updateEscalationConfigSchema,
  updateRoomSchema,
  updateRoomWorkersSchema,
  updateWorkerSchema,
  workerIdParamSchema,
  workTypeIdParamSchema,
} from '../validators/admin.validator.js';

export function createAdminRouter(rateLimiters = createRateLimiters()) {
  const router = Router();

  router.use(
    authenticate,
    requireRole(USER_ROLES.ADMIN),
    rateLimiters.generalApi
  );

// Dashboard & Complaints
router.get('/dashboard', adminController.getDashboard);

router.get(
  '/issues',
  validate({ query: listAdminIssuesQuerySchema }),
  adminController.listIssues
);

router.get(
  '/issues/:issueId',
  validate({ params: issueIdParamSchema }),
  adminController.getIssueById
);

router.patch(
  '/issues/:issueId/resolve',
  validate({ params: issueIdParamSchema, body: adminResolveIssueSchema }),
  adminController.resolveIssue
);

router.patch(
  '/issues/:issueId/reject',
  validate({ params: issueIdParamSchema, body: adminRejectIssueSchema }),
  adminController.rejectIssue
);

router.delete(
  '/issues/:issueId',
  validate({ params: issueIdParamSchema }),
  adminController.deleteIssue
);

// Work Types Management
router.get('/work-types', adminController.listWorkTypes);

router.post(
  '/work-types',
  validate({ body: createWorkTypeSchema }),
  adminController.createWorkType
);

router.delete(
  '/work-types/:workTypeId',
  validate({ params: workTypeIdParamSchema }),
  adminController.deleteWorkType
);

// Workers Management
router.get('/workers', adminController.listWorkers);

router.post(
  '/workers',
  validate({ body: createWorkerSchema }),
  adminController.createWorker
);

router.patch(
  '/workers/:workerId',
  validate({ params: workerIdParamSchema, body: updateWorkerSchema }),
  adminController.updateWorker
);

router.delete(
  '/workers/:workerId',
  validate({ params: workerIdParamSchema }),
  adminController.deleteWorker
);

// Rooms Management
router.get('/rooms', adminController.listRooms);

router.post(
  '/rooms',
  validate({ body: createRoomSchema }),
  adminController.createRoom
);

router.patch(
  '/rooms/:roomId',
  validate({ params: roomIdParamSchema, body: updateRoomSchema }),
  adminController.updateRoom
);

router.delete(
  '/rooms/:roomId',
  validate({ params: roomIdParamSchema }),
  adminController.deleteRoom
);

router.put(
  '/rooms/:roomId/workers',
  validate({ params: roomIdParamSchema, body: updateRoomWorkersSchema }),
  adminController.setRoomWorkers
);

// Escalation Configuration
router.get('/escalation-config', adminController.getEscalationConfig);

  router.put(
    '/escalation-config',
    validate({ body: updateEscalationConfigSchema }),
    adminController.upsertEscalationConfig
  );

  return router;
}

export default createAdminRouter();
