import crypto from 'node:crypto';
import path from 'node:path';
import env from '../config/env.js';
import prismaClient from '../db/index.js';
import { getRequestEnv } from '../middlewares/auth.middleware.js';
import { verifyImageMagicBytes } from '../middlewares/upload.middleware.js';
import * as defaultMetadataService from '../services/issueMetadata.service.js';
import * as defaultStorageService from '../services/storage.service.js';
import { buildCanonicalIssueImageUrl } from '../services/storage.service.js';
import ApiError from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { USER_ROLES } from '../utils/constants.js';
import logger from '../utils/logger.js';

const MIME_TO_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
});

function getStorageService(req) {
  return req.app?.locals?.services?.storage || defaultStorageService;
}

function getMetadataService(req) {
  return req.app?.locals?.services?.metadata || defaultMetadataService;
}

async function cleanupSupersededImageSafely({
  previousObjectKey,
  previousStorageProvider,
  currentIssueId,
  newObjectKey,
  storageService,
  metadataService,
  appEnv,
}) {
  if (!previousObjectKey || previousObjectKey === newObjectKey) {
    return;
  }

  try {
    const refCheck = await metadataService.isImageReferencedByAnyIssue(
      previousObjectKey,
      {
        excludeIssueId: currentIssueId,
        env: appEnv,
      }
    );
    if (refCheck.uncertain || refCheck.referenced) {
      return;
    }

    const prevUploadMeta = await metadataService.getUploadMetadata(
      previousObjectKey,
      { env: appEnv }
    );
    if (prevUploadMeta?.issueId && prevUploadMeta.issueId !== currentIssueId) {
      return;
    }

    await storageService.deleteIssueImage(previousObjectKey, {
      storageProvider:
        prevUploadMeta?.storageProvider || previousStorageProvider,
      env: appEnv,
    });
    await metadataService.finalizeDeleteUploadMetadata(
      previousObjectKey,
      prevUploadMeta,
      { env: appEnv }
    );
  } catch (err) {
    logger.warn('Failed to clean up superseded complaint image cleanly', {
      previousObjectKey,
      currentIssueId,
      error: err?.message,
    });
  }
}

export async function uploadIssueImage(req, res) {
  const appEnv = getRequestEnv(req, env);
  const storageService = getStorageService(req);
  const metadataService = getMetadataService(req);
  const db = req.app?.locals?.services?.prisma || prismaClient;

  if (!req.file || !req.file.buffer) {
    throw new ApiError(400, 'Image file is required under field name "image"');
  }
  if (!verifyImageMagicBytes(req.file.buffer, req.file.mimetype)) {
    throw new ApiError(
      400,
      'Uploaded file content does not match declared image type'
    );
  }
  const ext = MIME_TO_EXT[req.file.mimetype];
  if (!ext) {
    throw new ApiError(400, 'Unsupported image MIME type');
  }

  const issueId = req.validated?.body?.issueId;
  let existingIssue = null;
  let previousIssueMeta = null;
  let preAllocatedObjectKey = null;
  let unboundReservation = null;

  if (issueId) {
    existingIssue = await db.issue.findUnique({
      where: { id: issueId },
      include: { room: { select: { admin_id: true } } },
    });
    if (!existingIssue) {
      throw new ApiError(404, 'Complaint not found for image attachment');
    }

    const isOwnerStudent =
      req.user.role === USER_ROLES.STUDENT &&
      existingIssue.student_id === req.user.id;
    const isOwnerAdmin =
      req.user.role === USER_ROLES.ADMIN &&
      existingIssue.room?.admin_id === req.user.id;

    if (!isOwnerStudent && !isOwnerAdmin) {
      throw new ApiError(
        403,
        'You are not authorized to attach an image to this complaint'
      );
    }

    if (
      (isOwnerStudent && existingIssue.student_deleted_at) ||
      (isOwnerAdmin && existingIssue.admin_deleted_at)
    ) {
      throw new ApiError(404, 'Complaint not found for image attachment');
    }

    if (existingIssue.status !== 'REVIEW') {
      throw new ApiError(
        400,
        `Cannot attach an image because complaint status is ${existingIssue.status}`
      );
    }

    previousIssueMeta = await metadataService.getIssueMetadata(
      existingIssue.id,
      { env: appEnv }
    );
  } else {
    await metadataService.cleanupExpiredUploads({
      storageService,
      userFilter: { role: req.user.role, id: req.user.id },
      env: appEnv,
    });

    const maxUnbound = appEnv.MAX_UNBOUND_UPLOADS_PER_USER ?? 5;
    preAllocatedObjectKey = `issues/${crypto.randomUUID()}.${ext}`;
    const reserveResult = await metadataService.reserveUnboundUploadSlot(
      preAllocatedObjectKey,
      {
        fileName: path.basename(preAllocatedObjectKey),
        mimeType: req.file.mimetype,
        size: req.file.size,
        uploadedById: req.user.id,
        uploadedByRole: req.user.role,
      },
      { env: appEnv, maxUnbound }
    );

    if (reserveResult.status === 'QUOTA_EXCEEDED') {
      throw new ApiError(
        429,
        `Maximum of ${maxUnbound} unattached uploads reached. Remove or submit an existing upload before uploading another.`
      );
    }
    if (reserveResult.status !== 'OK') {
      throw new ApiError(409, 'Upload slot conflict; please retry');
    }
    unboundReservation = reserveResult.record;
  }

  let uploaded;
  try {
    uploaded = await storageService.uploadIssueImage(req.file, {
      env: appEnv,
      ...(preAllocatedObjectKey ? { objectKey: preAllocatedObjectKey } : {}),
    });
  } catch (err) {
    if (unboundReservation && preAllocatedObjectKey) {
      await metadataService
        .releaseUploadReservation(preAllocatedObjectKey, unboundReservation)
        .catch(() => {});
    }
    throw err;
  }

  const canonicalUrl =
    buildCanonicalIssueImageUrl(uploaded.objectKey, appEnv) || uploaded.url;
  const canonicalUploaded = {
    ...uploaded,
    url: canonicalUrl,
  };

  let uploadRecord;
  try {
    uploadRecord = await metadataService.recordUploadMetadata(
      canonicalUploaded.objectKey,
      {
        ...canonicalUploaded,
        fileName: path.basename(canonicalUploaded.objectKey),
        uploadedById: req.user.id,
        uploadedByRole: req.user.role,
        issueId: existingIssue ? existingIssue.id : null,
        ...(unboundReservation
          ? {
              createdAt: unboundReservation.createdAt,
              expiresAtMs: unboundReservation.expiresAtMs,
            }
          : {}),
      },
      { env: appEnv }
    );

    if (existingIssue) {
      await metadataService.updateIssueMetadata(
        existingIssue.id,
        {
          image: {
            objectKey: canonicalUploaded.objectKey,
            url: canonicalUrl,
            mimeType: canonicalUploaded.mimeType,
            size: canonicalUploaded.size,
            storageProvider: canonicalUploaded.storageProvider,
          },
        },
        { env: appEnv }
      );
      await metadataService.appendHistoryEvent(
        existingIssue.id,
        {
          type: 'IMAGE_ATTACHED',
          actorRole: req.user.role,
          actorId: req.user.id,
          message: 'Complaint image uploaded and attached',
          details: {
            objectKey: canonicalUploaded.objectKey,
            storageProvider: canonicalUploaded.storageProvider,
          },
        },
        { env: appEnv }
      );
    }
  } catch (err) {
    await storageService
      .deleteIssueImage(canonicalUploaded.objectKey, {
        storageProvider: canonicalUploaded.storageProvider,
        env: appEnv,
      })
      .catch(() => {});
    if (uploadRecord) {
      await metadataService
        .finalizeDeleteUploadMetadata(
          canonicalUploaded.objectKey,
          uploadRecord,
          { env: appEnv }
        )
        .catch(() => {});
    } else if (unboundReservation && preAllocatedObjectKey) {
      await metadataService
        .releaseUploadReservation(preAllocatedObjectKey, unboundReservation)
        .catch(() => {});
    }
    throw err;
  }

  if (existingIssue && previousIssueMeta?.image?.objectKey) {
    await cleanupSupersededImageSafely({
      previousObjectKey: previousIssueMeta.image.objectKey,
      previousStorageProvider: previousIssueMeta.image.storageProvider,
      currentIssueId: existingIssue.id,
      newObjectKey: canonicalUploaded.objectKey,
      storageService,
      metadataService,
      appEnv,
    });
  }

  return sendSuccess(
    res,
    201,
    {
      ...canonicalUploaded,
      attachedToIssueId: existingIssue ? existingIssue.id : null,
      ...(uploadRecord?.expiresAt ? { expiresAt: uploadRecord.expiresAt } : {}),
      persistenceNote:
        'PostgreSQL Issue table has no image column; reference is persisted in the application metadata store when linked to an issue.',
    },
    'Issue image uploaded successfully'
  );
}

async function assertCanAccessUploadedImage(
  req,
  objectKey,
  metadataService,
  db,
  appEnv
) {
  const uploadMeta = await metadataService.getUploadMetadata(objectKey, {
    env: appEnv,
  });
  if (!uploadMeta || uploadMeta.deleting || uploadMeta.pending) {
    throw new ApiError(404, 'Uploaded image not found');
  }

  if (!uploadMeta.issueId) {
    if (
      uploadMeta.uploadedById !== req.user.id ||
      uploadMeta.uploadedByRole !== req.user.role
    ) {
      throw new ApiError(
        403,
        'You are not authorized to access this uploaded image'
      );
    }
    return uploadMeta;
  }

  const issue = await db.issue.findUnique({
    where: { id: uploadMeta.issueId },
    include: { room: { select: { admin_id: true } } },
  });
  if (!issue) {
    throw new ApiError(404, 'Uploaded image not found');
  }

  if (req.user.role === USER_ROLES.STUDENT) {
    if (issue.student_id !== req.user.id) {
      throw new ApiError(
        403,
        'You are not authorized to access images for another student complaint'
      );
    }
    if (issue.student_deleted_at) {
      throw new ApiError(404, 'Uploaded image not found');
    }
    return uploadMeta;
  }

  if (req.user.role === USER_ROLES.WORKER) {
    if (issue.worker_id !== req.user.id) {
      throw new ApiError(
        403,
        'You are not authorized to access images for a complaint not assigned to you'
      );
    }
    if (issue.worker_deleted_at) {
      throw new ApiError(404, 'Uploaded image not found');
    }
    return uploadMeta;
  }

  if (req.user.role === USER_ROLES.ADMIN) {
    if (issue.room?.admin_id !== req.user.id) {
      throw new ApiError(
        403,
        'You are not authorized to access images for another admin room complaint'
      );
    }
    if (issue.admin_deleted_at) {
      throw new ApiError(404, 'Uploaded image not found');
    }
    return uploadMeta;
  }

  throw new ApiError(
    403,
    'You are not authorized to access this uploaded image'
  );
}

export async function getUploadedImage(req, res, next) {
  const appEnv = getRequestEnv(req, env);
  const storageService = getStorageService(req);
  const metadataService = getMetadataService(req);
  const db = req.app?.locals?.services?.prisma || prismaClient;
  const { fileName } = req.validated.params;
  const objectKey = `issues/${fileName}`;

  const uploadMeta = await assertCanAccessUploadedImage(
    req,
    objectKey,
    metadataService,
    db,
    appEnv
  );

  const asset = await storageService.readIssueImage(fileName, {
    storageProvider: uploadMeta.storageProvider,
    env: appEnv,
  });

  res.setHeader('Content-Type', asset.mimeType);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
  if (asset.contentLength !== undefined) {
    res.setHeader('Content-Length', String(asset.contentLength));
  }

  if (asset.buffer) {
    return res.status(200).send(asset.buffer);
  }

  if (asset.stream && typeof asset.stream.pipe === 'function') {
    res.status(200);
    asset.stream.on('error', (err) => {
      logger.error('Error while streaming complaint image to client', {
        objectKey,
        error: err?.message,
      });
      if (!res.headersSent) {
        return next(new ApiError(502, 'Unable to stream uploaded image'));
      }
      res.destroy(err);
      return undefined;
    });
    res.on('close', () => {
      if (!res.writableEnded && typeof asset.stream.destroy === 'function') {
        asset.stream.destroy();
      }
    });
    asset.stream.pipe(res);
    return undefined;
  }

  throw new ApiError(404, 'Uploaded image not found');
}

export const getLocalUploadedImage = getUploadedImage;

export async function deleteUploadedImage(req, res) {
  const appEnv = getRequestEnv(req, env);
  const storageService = getStorageService(req);
  const metadataService = getMetadataService(req);
  const { fileName } = req.validated.params;
  const objectKey = `issues/${fileName}`;

  const claimResult = await metadataService.claimUnboundUploadForDeletion(
    objectKey,
    {
      actorId: req.user.id,
      actorRole: req.user.role,
      env: appEnv,
    }
  );

  if (claimResult.status === 'NOT_FOUND') {
    throw new ApiError(404, 'Uploaded image not found');
  }
  if (claimResult.status === 'FORBIDDEN') {
    throw new ApiError(
      403,
      'You are not authorized to delete this uploaded image'
    );
  }
  if (claimResult.status === 'BOUND') {
    throw new ApiError(
      409,
      'Cannot delete an image that is already attached to a complaint'
    );
  }

  const refCheck = await metadataService.isImageReferencedByAnyIssue(objectKey, {
    env: appEnv,
  });
  if (refCheck.uncertain) {
    await metadataService.releaseUploadDeletionClaim(objectKey);
    throw new ApiError(503, 'Upload metadata service temporarily unavailable');
  }
  if (refCheck.referenced) {
    await metadataService.releaseUploadDeletionClaim(objectKey);
    throw new ApiError(
      409,
      'Cannot delete an image that is already attached to a complaint'
    );
  }

  try {
    await storageService.deleteIssueImage(objectKey, {
      storageProvider: claimResult.record.storageProvider,
      env: appEnv,
    });
  } catch (err) {
    await metadataService.releaseUploadDeletionClaim(objectKey);
    throw err;
  }

  await metadataService.finalizeDeleteUploadMetadata(
    objectKey,
    claimResult.record
  );

  return sendSuccess(
    res,
    200,
    { objectKey, deleted: true },
    'Uploaded image deleted successfully'
  );
}
