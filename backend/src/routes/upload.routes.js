import { Router } from 'express';
import * as uploadController from '../controllers/upload.controller.js';
import { authenticate, requireRole } from '../middlewares/auth.middleware.js';
import { uploadSingleIssueImage } from '../middlewares/upload.middleware.js';
import validate from '../middlewares/validate.middleware.js';
import { USER_ROLES } from '../utils/constants.js';
import {
  uploadFilenameParamSchema,
  uploadIssueBodySchema,
} from '../validators/upload.validator.js';

const router = Router();

router.post(
  '/issues',
  authenticate,
  requireRole(USER_ROLES.STUDENT, USER_ROLES.ADMIN),
  uploadSingleIssueImage,
  validate({ body: uploadIssueBodySchema }),
  uploadController.uploadIssueImage
);

router.get(
  '/issues/:fileName',
  validate({ params: uploadFilenameParamSchema }),
  uploadController.getLocalUploadedImage
);

export default router;
