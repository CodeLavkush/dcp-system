import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import env from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import { ALLOWED_IMAGE_MIMES } from '../utils/constants.js';
import logger from '../utils/logger.js';
import { verifyImageMagicBytes } from '../middlewares/upload.middleware.js';

const MIME_TO_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
});

const EXT_TO_MIME = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});

export const SAFE_ISSUE_FILENAME_REGEX =
  /^[a-zA-Z0-9-]+\.(jpg|jpeg|png|webp|gif)$/;
export const SAFE_ISSUE_OBJECT_KEY_REGEX =
  /^issues\/([a-zA-Z0-9-]+\.(jpg|jpeg|png|webp|gif))$/;

const DEFAULT_LOCAL_UPLOAD_DIR = path.resolve(
  process.cwd(),
  'uploads',
  'issues'
);

export function extractIssueFileName(fileNameOrKey) {
  if (typeof fileNameOrKey !== 'string') {
    return null;
  }
  const trimmed = fileNameOrKey.trim();
  if (SAFE_ISSUE_FILENAME_REGEX.test(trimmed)) {
    return trimmed;
  }
  const keyMatch = SAFE_ISSUE_OBJECT_KEY_REGEX.exec(trimmed);
  return keyMatch ? keyMatch[1] : null;
}

export function buildCanonicalIssueImageUrl(objectKeyOrFileName, appEnv = env) {
  const fileName = extractIssueFileName(objectKeyOrFileName);
  if (!fileName) {
    return null;
  }
  const baseUrl = appEnv?.APP_URL ? appEnv.APP_URL.replace(/\/+$/, '') : '';
  return baseUrl
    ? `${baseUrl}/api/v1/uploads/issues/${fileName}`
    : `/api/v1/uploads/issues/${fileName}`;
}

function resolveSafeImageMimeType(contentType, fileName) {
  const raw = typeof contentType === 'string'
    ? contentType.split(';')[0].trim().toLowerCase()
    : '';
  if (ALLOWED_IMAGE_MIMES.includes(raw)) {
    return raw;
  }
  const ext = path.extname(fileName).toLowerCase();
  return EXT_TO_MIME[ext] || 'application/octet-stream';
}

function resolveLocalImagePath(fileName, uploadDir = DEFAULT_LOCAL_UPLOAD_DIR) {
  const safeName = extractIssueFileName(fileName);
  if (!safeName || safeName !== fileName) {
    throw new ApiError(400, 'Invalid image filename');
  }
  const resolvedDir = path.resolve(uploadDir);
  const resolvedPath = path.resolve(resolvedDir, safeName);
  if (!resolvedPath.startsWith(resolvedDir + path.sep)) {
    throw new ApiError(400, 'Invalid image path');
  }
  return resolvedPath;
}

function isR2NotFoundError(err) {
  return (
    err?.name === 'NoSuchKey' ||
    err?.Code === 'NoSuchKey' ||
    err?.name === 'NotFound' ||
    err?.$metadata?.httpStatusCode === 404
  );
}

async function normalizeS3BodyToAssetPayload(body) {
  if (!body) {
    return null;
  }
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
    return { buffer: Buffer.from(body) };
  }
  if (typeof body.pipe === 'function') {
    return { stream: body };
  }
  if (typeof body.getReader === 'function') {
    return { stream: Readable.fromWeb(body) };
  }
  if (typeof body.transformToByteArray === 'function') {
    const bytes = await body.transformToByteArray();
    return { buffer: Buffer.from(bytes) };
  }
  return null;
}

export function createStorageService(defaultOptions = {}) {
  const baseEnv = defaultOptions.env || env;
  const localUploadDir = defaultOptions.localUploadDir
    ? path.resolve(defaultOptions.localUploadDir)
    : DEFAULT_LOCAL_UPLOAD_DIR;

  let cachedS3Client = null;
  let cachedR2Signature = '';

  function getR2Client(appEnv, options = {}) {
    if (options.r2Client) {
      return options.r2Client;
    }
    if (defaultOptions.r2Client) {
      return defaultOptions.r2Client;
    }
    if (typeof defaultOptions.getR2Client === 'function') {
      return defaultOptions.getR2Client(appEnv);
    }

    const signature = `${appEnv.R2_REGION}|${appEnv.R2_ENDPOINT}|${appEnv.R2_ACCESS_KEY_ID}`;
    if (!cachedS3Client || cachedR2Signature !== signature) {
      cachedS3Client = new S3Client({
        region: appEnv.R2_REGION || 'auto',
        endpoint: appEnv.R2_ENDPOINT,
        credentials: {
          accessKeyId: appEnv.R2_ACCESS_KEY_ID,
          secretAccessKey: appEnv.R2_SECRET_ACCESS_KEY,
        },
      });
      cachedR2Signature = signature;
    }
    return cachedS3Client;
  }

  function hasUsableR2Config(appEnv, options = {}) {
    return Boolean(
      options.r2Client ||
        defaultOptions.r2Client ||
        defaultOptions.getR2Client ||
        appEnv?.HAS_R2_CONFIG
    );
  }

  async function uploadIssueImage(file, options = {}) {
    const appEnv = options.env || baseEnv;

    if (!file || !file.buffer) {
      throw new ApiError(400, 'Image file is required under field name "image"');
    }

    if (!verifyImageMagicBytes(file.buffer, file.mimetype)) {
      throw new ApiError(
        400,
        'Uploaded file content does not match declared image type'
      );
    }

    const ext = MIME_TO_EXT[file.mimetype];
    if (!ext) {
      throw new ApiError(400, 'Unsupported image MIME type');
    }

    let fileName = `${crypto.randomUUID()}.${ext}`;
    if (options.objectKey || options.fileName) {
      const requestedFileName = extractIssueFileName(
        options.objectKey || options.fileName
      );
      if (!requestedFileName) {
        throw new ApiError(400, 'Invalid pre-allocated image object key');
      }
      const expectedExt = ext === 'jpg' ? ['.jpg', '.jpeg'] : [`.${ext}`];
      if (!expectedExt.includes(path.extname(requestedFileName).toLowerCase())) {
        throw new ApiError(
          400,
          'Pre-allocated image key extension does not match verified image type'
        );
      }
      fileName = requestedFileName;
    }

    const objectKey = `issues/${fileName}`;
    const canonicalUrl = buildCanonicalIssueImageUrl(fileName, appEnv);

    if (appEnv.STORAGE_DRIVER === 'r2') {
      if (!hasUsableR2Config(appEnv, options)) {
        throw new ApiError(
          500,
          'Cloudflare R2 storage driver selected, but R2 configuration is incomplete'
        );
      }

      const client = getR2Client(appEnv, options);
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: appEnv.R2_BUCKET_NAME,
            Key: objectKey,
            Body: file.buffer,
            ContentType: file.mimetype,
            ContentLength: file.size,
          })
        );
      } catch (err) {
        logger.error('Failed to upload complaint image to Cloudflare R2', {
          objectKey,
          error: err?.message,
        });
        throw new ApiError(
          502,
          'Unable to store uploaded image in object storage'
        );
      }

      return {
        objectKey,
        url: canonicalUrl,
        mimeType: file.mimetype,
        size: file.size,
        storageProvider: 'r2',
      };
    }

    await fs.mkdir(localUploadDir, { recursive: true });
    const destination = resolveLocalImagePath(fileName, localUploadDir);
    await fs.writeFile(destination, file.buffer);

    return {
      objectKey,
      url: canonicalUrl,
      mimeType: file.mimetype,
      size: file.size,
      storageProvider: 'local',
    };
  }

  async function readIssueImage(fileNameOrKey, options = {}) {
    const appEnv = options.env || baseEnv;
    const fileName = extractIssueFileName(fileNameOrKey);
    if (!fileName) {
      throw new ApiError(400, 'Invalid image filename');
    }

    const provider =
      options.storageProvider ||
      (appEnv.STORAGE_DRIVER === 'r2' ? 'r2' : 'local');

    if (provider === 'r2') {
      if (!hasUsableR2Config(appEnv, options)) {
        throw new ApiError(
          500,
          'Cloudflare R2 storage driver selected, but R2 configuration is incomplete'
        );
      }

      const client = getR2Client(appEnv, options);
      const objectKey = `issues/${fileName}`;

      try {
        const result = await client.send(
          new GetObjectCommand({
            Bucket: appEnv.R2_BUCKET_NAME,
            Key: objectKey,
          })
        );

        const assetPayload = await normalizeS3BodyToAssetPayload(result?.Body);
        if (!assetPayload) {
          throw new ApiError(404, 'Uploaded image not found');
        }

        return {
          ...assetPayload,
          mimeType: resolveSafeImageMimeType(result?.ContentType, fileName),
          contentLength:
            typeof result?.ContentLength === 'number'
              ? result.ContentLength
              : assetPayload.buffer
                ? assetPayload.buffer.length
                : undefined,
        };
      } catch (err) {
        if (err instanceof ApiError) {
          throw err;
        }
        if (isR2NotFoundError(err)) {
          throw new ApiError(404, 'Uploaded image not found');
        }
        logger.error('Failed to stream complaint image from Cloudflare R2', {
          objectKey,
          error: err?.message,
        });
        throw new ApiError(502, 'Unable to retrieve uploaded image');
      }
    }

    const resolvedPath = resolveLocalImagePath(fileName, localUploadDir);
    try {
      const buffer = await fs.readFile(resolvedPath);
      const ext = path.extname(fileName).toLowerCase();
      return {
        buffer,
        mimeType: EXT_TO_MIME[ext] || 'application/octet-stream',
        contentLength: buffer.length,
      };
    } catch (err) {
      if (err.code === 'ENOENT') {
        throw new ApiError(404, 'Uploaded image not found');
      }
      throw err;
    }
  }

  async function readLocalIssueImage(fileName, options = {}) {
    return readIssueImage(fileName, { ...options, storageProvider: 'local' });
  }

  async function deleteIssueImage(fileNameOrKey, options = {}) {
    const appEnv = options.env || baseEnv;
    const fileName = extractIssueFileName(fileNameOrKey);
    if (!fileName) {
      throw new ApiError(400, 'Invalid image filename');
    }

    const objectKey = `issues/${fileName}`;
    const provider =
      options.storageProvider ||
      (appEnv.STORAGE_DRIVER === 'r2' ? 'r2' : 'local');

    if (provider === 'r2') {
      if (!hasUsableR2Config(appEnv, options)) {
        throw new ApiError(
          500,
          'Cloudflare R2 storage driver selected, but R2 configuration is incomplete'
        );
      }

      const client = getR2Client(appEnv, options);
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: appEnv.R2_BUCKET_NAME,
            Key: objectKey,
          })
        );
        return { deleted: true, objectKey };
      } catch (err) {
        if (isR2NotFoundError(err)) {
          return { deleted: true, objectKey, alreadyMissing: true };
        }
        logger.error('Failed to delete complaint image from Cloudflare R2', {
          objectKey,
          error: err?.message,
        });
        throw new ApiError(502, 'Unable to delete uploaded image from storage');
      }
    }

    const resolvedPath = resolveLocalImagePath(fileName, localUploadDir);
    try {
      await fs.unlink(resolvedPath);
      return { deleted: true, objectKey };
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { deleted: true, objectKey, alreadyMissing: true };
      }
      throw err;
    }
  }

  return {
    uploadIssueImage,
    readIssueImage,
    readLocalIssueImage,
    deleteIssueImage,
  };
}

const defaultStorageService = createStorageService();

export const uploadIssueImage = defaultStorageService.uploadIssueImage;
export const readIssueImage = defaultStorageService.readIssueImage;
export const readLocalIssueImage = defaultStorageService.readLocalIssueImage;
export const deleteIssueImage = defaultStorageService.deleteIssueImage;
