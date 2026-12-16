import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import env from '../config/env.js';
import ApiError from '../utils/ApiError.js';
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

const LOCAL_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'issues');

let s3Client = null;
function getR2Client() {
  if (!s3Client) {
    s3Client = new S3Client({
      region: env.R2_REGION || 'auto',
      endpoint: env.R2_ENDPOINT,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

export async function uploadIssueImage(file) {
  if (!file || !file.buffer) {
    throw new ApiError(400, 'Image file is required under field name "image"');
  }

  if (!verifyImageMagicBytes(file.buffer, file.mimetype)) {
    throw new ApiError(400, 'Uploaded file content does not match declared image type');
  }

  const ext = MIME_TO_EXT[file.mimetype];
  if (!ext) {
    throw new ApiError(400, 'Unsupported image MIME type');
  }

  const fileName = `${crypto.randomUUID()}.${ext}`;
  const objectKey = `issues/${fileName}`;

  if (env.STORAGE_DRIVER === 'r2') {
    if (!env.HAS_R2_CONFIG) {
      throw new ApiError(
        500,
        'Cloudflare R2 storage driver selected, but R2 configuration is incomplete'
      );
    }

    const client = getR2Client();
    await client.send(
      new PutObjectCommand({
        Bucket: env.R2_BUCKET_NAME,
        Key: objectKey,
        Body: file.buffer,
        ContentType: file.mimetype,
        ContentLength: file.size,
      })
    );

    const publicBase = env.R2_PUBLIC_URL
      ? env.R2_PUBLIC_URL.replace(/\/+$/, '')
      : `${env.R2_ENDPOINT.replace(/\/+$/, '')}/${env.R2_BUCKET_NAME}`;

    return {
      objectKey,
      url: `${publicBase}/${objectKey}`,
      mimeType: file.mimetype,
      size: file.size,
      storageProvider: 'r2',
    };
  }

  await fs.mkdir(LOCAL_UPLOAD_DIR, { recursive: true });
  const destination = path.join(LOCAL_UPLOAD_DIR, fileName);
  await fs.writeFile(destination, file.buffer);

  const baseUrl = env.APP_URL.replace(/\/+$/, '');
  return {
    objectKey,
    url: `${baseUrl}/api/v1/uploads/issues/${fileName}`,
    mimeType: file.mimetype,
    size: file.size,
    storageProvider: 'local',
  };
}

export async function readLocalIssueImage(fileName) {
  if (!fileName || !/^[a-zA-Z0-9-]+\.(jpg|jpeg|png|webp|gif)$/.test(fileName)) {
    throw new ApiError(400, 'Invalid image filename');
  }

  const resolvedPath = path.resolve(LOCAL_UPLOAD_DIR, fileName);
  if (!resolvedPath.startsWith(LOCAL_UPLOAD_DIR + path.sep)) {
    throw new ApiError(400, 'Invalid image path');
  }

  try {
    const buffer = await fs.readFile(resolvedPath);
    const ext = path.extname(fileName).toLowerCase();
    return {
      buffer,
      mimeType: EXT_TO_MIME[ext] || 'application/octet-stream',
    };
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new ApiError(404, 'Uploaded image not found');
    }
    throw err;
  }
}
