import prismaClient from '../db/index.js';
import * as defaultStorageService from '../services/storage.service.js';
import * as defaultMetadataService from '../services/issueMetadata.service.js';
import ApiError from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { USER_ROLES } from '../utils/constants.js';

function getStorageService(req) {
  return req.app?.locals?.services?.storage || defaultStorageService;
}

function getMetadataService(req) {
  return req.app?.locals?.services?.metadata || defaultMetadataService;
}

export async function uploadIssueImage(req, res) {
  const storageService = getStorageService(req);
  const metadataService = getMetadataService(req);
  const db = req.app?.locals?.services?.prisma || prismaClient;

  const issueId = req.validated?.body?.issueId;
  let existingIssue = null;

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
      throw new ApiError(403, 'You are not authorized to attach an image to this complaint');
    }

    if (existingIssue.status !== 'REVIEW') {
      throw new ApiError(
        400,
        `Cannot attach an image because complaint status is ${existingIssue.status}`
      );
    }
  }

  const uploaded = await storageService.uploadIssueImage(req.file);

  if (existingIssue) {
    await metadataService.updateIssueMetadata(existingIssue.id, {
      image: {
        objectKey: uploaded.objectKey,
        url: uploaded.url,
        mimeType: uploaded.mimeType,
        size: uploaded.size,
        storageProvider: uploaded.storageProvider,
      },
    });
    await metadataService.appendHistoryEvent(existingIssue.id, {
      type: 'IMAGE_ATTACHED',
      actorRole: req.user.role,
      actorId: req.user.id,
      message: 'Complaint image uploaded and attached',
      details: {
        objectKey: uploaded.objectKey,
        storageProvider: uploaded.storageProvider,
      },
    });
  }

  return sendSuccess(
    res,
    201,
    {
      ...uploaded,
      attachedToIssueId: existingIssue ? existingIssue.id : null,
      persistenceNote:
        'PostgreSQL Issue table has no image column; reference is persisted in the application metadata store when linked to an issue.',
    },
    'Issue image uploaded successfully'
  );
}

export async function getLocalUploadedImage(req, res) {
  const storageService = getStorageService(req);
  const { fileName } = req.validated.params;
  const { buffer, mimeType } = await storageService.readLocalIssueImage(fileName);
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(buffer);
}
