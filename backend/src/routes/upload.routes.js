import { Router } from 'express';
import * as uploadController from '../controllers/upload.controller.js';
import { authenticate, requireRole } from '../middlewares/auth.middleware.js';
import { createRateLimiters } from '../middlewares/rateLimit.middleware.js';
import { uploadSingleIssueImage } from '../middlewares/upload.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { USER_ROLES } from '../utils/constants.js';
import {
  uploadFilenameParamSchema,
  uploadIssueBodySchema,
} from '../validators/upload.validator.js';

export function createUploadRouter(rateLimiters = createRateLimiters()) {
  const router = Router();

  router.post(
    '/issues',
    authenticate,
    requireRole(USER_ROLES.STUDENT, USER_ROLES.ADMIN),
    rateLimiters.issueUpload,
    uploadSingleIssueImage,
    validate({ body: uploadIssueBodySchema }),
    uploadController.uploadIssueImage
  );

  router.get(
    '/issues/:fileName',
    authenticate,
    requireRole(USER_ROLES.STUDENT, USER_ROLES.WORKER, USER_ROLES.ADMIN),
    rateLimiters.generalApi,
    validate({ params: uploadFilenameParamSchema }),
    uploadController.getUploadedImage
  );

  router.delete(
    '/issues/:fileName',
    authenticate,
    requireRole(USER_ROLES.STUDENT, USER_ROLES.ADMIN),
    rateLimiters.issueUploadDelete,
    validate({ params: uploadFilenameParamSchema }),
    uploadController.deleteUploadedImage
  );

  return router;
}

export default createUploadRouter();
