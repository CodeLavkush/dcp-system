import { Router } from 'express';
import * as workerController from '../controllers/worker.controller.js';
import { authenticate, requireRole } from '../middlewares/auth.middleware.js';
import { createRateLimiters } from '../middlewares/rateLimit.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { USER_ROLES } from '../utils/constants.js';
import { issueIdParamSchema } from '../validators/student.validator.js';
import {
  acceptIssueSchema,
  listWorkerIssuesQuerySchema,
  rejectIssueSchema,
  resolveIssueSchema,
  updateIssueStatusSchema,
} from '../validators/worker.validator.js';

export function createWorkerRouter(rateLimiters = createRateLimiters()) {
  const router = Router();

  router.use(
    authenticate,
    requireRole(USER_ROLES.WORKER),
    rateLimiters.generalApi
  );

  router.get('/dashboard', workerController.getDashboard);

  router.get(
    '/issues',
    validate({ query: listWorkerIssuesQuerySchema }),
    workerController.listAssignedIssues
  );

  router.get(
    '/issues/:issueId',
    validate({ params: issueIdParamSchema }),
    workerController.getAssignedIssueById
  );

  router.patch(
    '/issues/:issueId/accept',
    validate({ params: issueIdParamSchema, body: acceptIssueSchema }),
    workerController.acceptIssue
  );

  router.patch(
    '/issues/:issueId/reject',
    validate({ params: issueIdParamSchema, body: rejectIssueSchema }),
    workerController.rejectIssue
  );

  router.patch(
    '/issues/:issueId/status',
    validate({ params: issueIdParamSchema, body: updateIssueStatusSchema }),
    workerController.updateIssueStatus
  );

  router.patch(
    '/issues/:issueId/resolve',
    validate({ params: issueIdParamSchema, body: resolveIssueSchema }),
    workerController.resolveIssue
  );

  router.delete(
    '/issues/:issueId',
    validate({ params: issueIdParamSchema }),
    workerController.deleteIssue
  );

  return router;
}

export default createWorkerRouter();
