import crypto from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createClient } from '@supabase/supabase-js';
import env, {
  isPlaceholderSupabaseValue,
  isValidSupabaseBucketName,
} from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import { ALLOWED_IMAGE_MIMES } from '../utils/constants.js';
import logger from '../utils/logger.js';
import { verifyImageMagicBytes } from '../middlewares/upload.middleware.js';

export const SUPABASE_STORAGE_PROVIDER = 'supabase';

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

export function resolveRecordStorageProvider(record) {
  if (!record || typeof record !== 'object') {
    return null;
  }
  if (typeof record.storageProvider === 'string' && record.storageProvider.trim()) {
    return record.storageProvider.trim().toLowerCase();
  }
  if (
    typeof record.url === 'string' &&
    /r2\.dev|cloudflarestorage\.com/i.test(record.url)
  ) {
    return 'r2';
  }
  return null;
}

export function isLegacyUnsupportedProvider(provider) {
  return Boolean(provider && String(provider).trim().toLowerCase() !== SUPABASE_STORAGE_PROVIDER);
}

function resolveSafeImageMimeType(contentType, fileName) {
  const raw =
    typeof contentType === 'string'
      ? contentType.split(';')[0].trim().toLowerCase()
      : '';
  if (ALLOWED_IMAGE_MIMES.includes(raw)) {
    return raw;
  }
  const ext = path.extname(fileName).toLowerCase();
  return EXT_TO_MIME[ext] || 'application/octet-stream';
}

function isSupabaseNotFoundError(err) {
  if (!err) {
    return false;
  }
  const msg = String(err?.message || '');
  if (
    err?.code === 'NoSuchBucket' ||
    /no such bucket|bucket not found|specified bucket does not exist/i.test(msg)
  ) {
    return false;
  }
  return (
    err?.status === 404 ||
    err?.statusCode === 404 ||
    String(err?.statusCode || '') === '404' ||
    err?.code === 'NoSuchKey' ||
    err?.name === 'NoSuchKey' ||
    err?.error === 'not_found' ||
    /object not found|resource was not found|no such key|does not exist/i.test(
      msg
    )
  );
}

async function normalizeAssetPayload(body) {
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
  if (typeof body.arrayBuffer === 'function') {
    const ab = await body.arrayBuffer();
    return { buffer: Buffer.from(ab) };
  }
  return null;
}

function isValidDirectSupabaseConfig(appEnv) {
  const url = String(appEnv?.SUPABASE_URL || '').trim();
  const key = String(appEnv?.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = String(appEnv?.SUPABASE_STORAGE_BUCKET || '').trim();
  if (!url || !key || !bucket) {
    return false;
  }
  if (isPlaceholderSupabaseValue(url) || isPlaceholderSupabaseValue(key)) {
    return false;
  }
  if (!isValidSupabaseBucketName(bucket)) {
    return false;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (appEnv?.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function createStorageService(defaultOptions = {}) {
  const baseEnv = defaultOptions.env || env;
  let cachedSupabaseClient = null;
  let cachedSupabaseSignature = '';

  function getSupabaseClient(appEnv, options = {}) {
    if (options.supabaseClient) {
      return options.supabaseClient;
    }
    if (defaultOptions.supabaseClient) {
      return defaultOptions.supabaseClient;
    }
    if (typeof defaultOptions.getSupabaseClient === 'function') {
      return defaultOptions.getSupabaseClient(appEnv);
    }

    if (!isValidDirectSupabaseConfig(appEnv)) {
      throw new ApiError(
        500,
        'Supabase Storage configuration is missing or incomplete'
      );
    }

    const keyDigest = crypto
      .createHash('sha256')
      .update(String(appEnv.SUPABASE_SERVICE_ROLE_KEY || ''))
      .digest('hex');
    const timeoutMs =
      options.requestTimeoutMs ?? defaultOptions.requestTimeoutMs ?? 30000;
    const customFetch = options.fetch || defaultOptions.fetch;
    const signature = `${appEnv.SUPABASE_URL}|${keyDigest}|${timeoutMs}|${Boolean(customFetch)}`;
    if (!cachedSupabaseClient || cachedSupabaseSignature !== signature) {
      const baseFetch = customFetch || globalThis.fetch;
      const boundedFetch =
        typeof baseFetch === 'function' && timeoutMs > 0
          ? (input, init = {}) => {
              const timeoutSignal = AbortSignal.timeout(timeoutMs);
              const signal = init?.signal
                ? AbortSignal.any([init.signal, timeoutSignal])
                : timeoutSignal;
              return baseFetch(input, { ...init, signal });
            }
          : baseFetch;

      cachedSupabaseClient = createClient(
        appEnv.SUPABASE_URL,
        appEnv.SUPABASE_SERVICE_ROLE_KEY,
        {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
          ...(boundedFetch ? { global: { fetch: boundedFetch } } : {}),
        }
      );
      cachedSupabaseSignature = signature;
    }
    return cachedSupabaseClient;
  }

  function hasUsableSupabaseConfig(appEnv, options = {}) {
    const bucketName = String(appEnv?.SUPABASE_STORAGE_BUCKET || '').trim();
    if (!isValidSupabaseBucketName(bucketName)) {
      return false;
    }
    if (
      options.supabaseClient ||
      defaultOptions.supabaseClient ||
      defaultOptions.getSupabaseClient
    ) {
      return true;
    }
    return Boolean(
      appEnv?.HAS_SUPABASE_CONFIG || isValidDirectSupabaseConfig(appEnv)
    );
  }

  function getSupabaseBucketApi(appEnv, options = {}) {
    if (!hasUsableSupabaseConfig(appEnv, options)) {
      throw new ApiError(
        500,
        'Supabase Storage configuration is missing or incomplete'
      );
    }
    const client = getSupabaseClient(appEnv, options);
    return client.storage.from(appEnv.SUPABASE_STORAGE_BUCKET);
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
    const bucket = getSupabaseBucketApi(appEnv, options);

    try {
      const result = await bucket.upload(objectKey, file.buffer, {
        contentType: file.mimetype,
        upsert: false,
      });
      if (result?.error) {
        throw result.error;
      }
      if (!result || !result.data || typeof result.data.path !== 'string') {
        throw new Error('Unexpected response from Supabase Storage upload');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      logger.error('Failed to upload complaint image to Supabase Storage', {
        objectKey,
        statusCode: err?.statusCode || err?.status,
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
      storageProvider: SUPABASE_STORAGE_PROVIDER,
    };
  }

  async function readIssueImage(fileNameOrKey, options = {}) {
    const appEnv = options.env || baseEnv;
    const fileName = extractIssueFileName(fileNameOrKey);
    if (!fileName) {
      throw new ApiError(400, 'Invalid image filename');
    }

    if (isLegacyUnsupportedProvider(options.storageProvider)) {
      throw new ApiError(
        410,
        'Uploaded image is unavailable because legacy storage is no longer supported'
      );
    }

    const bucket = getSupabaseBucketApi(appEnv, options);
    const objectKey = `issues/${fileName}`;

    try {
      const result = await bucket.download(objectKey);
      if (result?.error) {
        throw result.error;
      }
      if (!result || result.data === null || result.data === undefined) {
        throw new ApiError(404, 'Uploaded image not found');
      }

      const assetPayload = await normalizeAssetPayload(result.data);
      if (!assetPayload) {
        throw new Error('Unexpected payload format from Supabase Storage download');
      }

      return {
        ...assetPayload,
        mimeType: resolveSafeImageMimeType(result.data?.type, fileName),
        contentLength:
          typeof result.data?.size === 'number'
            ? result.data.size
            : assetPayload.buffer
              ? assetPayload.buffer.length
              : undefined,
      };
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      if (isSupabaseNotFoundError(err)) {
        throw new ApiError(404, 'Uploaded image not found');
      }
      logger.error('Failed to retrieve complaint image from Supabase Storage', {
        objectKey,
        statusCode: err?.statusCode || err?.status,
        error: err?.message,
      });
      throw new ApiError(502, 'Unable to retrieve uploaded image');
    }
  }

  async function deleteIssueImage(fileNameOrKey, options = {}) {
    const appEnv = options.env || baseEnv;
    const fileName = extractIssueFileName(fileNameOrKey);
    if (!fileName) {
      throw new ApiError(400, 'Invalid image filename');
    }

    const objectKey = `issues/${fileName}`;
    if (isLegacyUnsupportedProvider(options.storageProvider)) {
      return { deleted: true, objectKey, legacySkipped: true };
    }

    const bucket = getSupabaseBucketApi(appEnv, options);
    try {
      const result = await bucket.remove([objectKey]);
      if (result?.error) {
        throw result.error;
      }
      if (!result || typeof result !== 'object') {
        throw new Error('Unexpected response from Supabase Storage delete');
      }
      if (Array.isArray(result.data) && result.data.length === 0) {
        return { deleted: true, objectKey, alreadyMissing: true };
      }
      return { deleted: true, objectKey };
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      if (isSupabaseNotFoundError(err)) {
        return { deleted: true, objectKey, alreadyMissing: true };
      }
      logger.error('Failed to delete complaint image from Supabase Storage', {
        objectKey,
        statusCode: err?.statusCode || err?.status,
        error: err?.message,
      });
      throw new ApiError(502, 'Unable to delete uploaded image from storage');
    }
  }

  async function issueImageExists(fileNameOrKey, options = {}) {
    const appEnv = options.env || baseEnv;
    const fileName = extractIssueFileName(fileNameOrKey);
    if (!fileName) {
      throw new ApiError(400, 'Invalid image filename');
    }

    const objectKey = `issues/${fileName}`;
    if (isLegacyUnsupportedProvider(options.storageProvider)) {
      return {
        exists: false,
        objectKey,
        storageProvider: String(options.storageProvider),
        legacyUnsupported: true,
      };
    }

    const bucket = getSupabaseBucketApi(appEnv, options);
    try {
      if (typeof bucket.exists === 'function') {
        const result = await bucket.exists(objectKey);
        if (result?.error) {
          if (isSupabaseNotFoundError(result.error)) {
            return {
              exists: false,
              objectKey,
              storageProvider: SUPABASE_STORAGE_PROVIDER,
            };
          }
          throw result.error;
        }
        if (!result || typeof result.data !== 'boolean') {
          throw new Error('Unexpected response from Supabase Storage exists check');
        }
        return {
          exists: result.data,
          objectKey,
          storageProvider: SUPABASE_STORAGE_PROVIDER,
        };
      }

      if (typeof bucket.info === 'function') {
        const result = await bucket.info(objectKey);
        if (result?.error) {
          if (isSupabaseNotFoundError(result.error)) {
            return {
              exists: false,
              objectKey,
              storageProvider: SUPABASE_STORAGE_PROVIDER,
            };
          }
          throw result.error;
        }
        if (!result || typeof result !== 'object') {
          throw new Error('Unexpected response from Supabase Storage info check');
        }
        return {
          exists: Boolean(result.data),
          objectKey,
          storageProvider: SUPABASE_STORAGE_PROVIDER,
        };
      }

      const result = await bucket.list('issues', {
        search: fileName,
        limit: 10,
      });
      if (result?.error) {
        throw result.error;
      }
      if (!result || !Array.isArray(result.data)) {
        throw new Error('Unexpected response from Supabase Storage list check');
      }
      const matched = result.data.some((item) => item?.name === fileName);
      return {
        exists: matched,
        objectKey,
        storageProvider: SUPABASE_STORAGE_PROVIDER,
      };
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      if (isSupabaseNotFoundError(err)) {
        return {
          exists: false,
          objectKey,
          storageProvider: SUPABASE_STORAGE_PROVIDER,
        };
      }
      logger.error('Failed to check image existence in Supabase Storage', {
        objectKey,
        statusCode: err?.statusCode || err?.status,
        error: err?.message,
      });
      throw new ApiError(502, 'Unable to verify uploaded image existence');
    }
  }

  return {
    uploadIssueImage,
    readIssueImage,
    deleteIssueImage,
    issueImageExists,
  };
}

const defaultStorageService = createStorageService();

export const uploadIssueImage = defaultStorageService.uploadIssueImage;
export const readIssueImage = defaultStorageService.readIssueImage;
export const deleteIssueImage = defaultStorageService.deleteIssueImage;
export const issueImageExists = defaultStorageService.issueImageExists;
