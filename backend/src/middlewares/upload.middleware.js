import multer from 'multer';
import env from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import { ALLOWED_IMAGE_MIMES } from '../utils/constants.js';

const storage = multer.memoryStorage();

function imageFileFilter(_req, file, cb) {
  if (!ALLOWED_IMAGE_MIMES.includes(file.mimetype)) {
    return cb(
      new ApiError(
        400,
        `Unsupported image format. Allowed MIME types: ${ALLOWED_IMAGE_MIMES.join(', ')}`
      )
    );
  }
  return cb(null, true);
}

export const uploadSingleIssueImage = multer({
  storage,
  limits: {
    fileSize: env.MAX_UPLOAD_SIZE_BYTES,
    files: 1,
  },
  fileFilter: imageFileFilter,
}).single('image');

/**
 * Verify image magic bytes so spoofed MIME headers are rejected.
 * @param {Buffer} buffer
 * @param {string} mimeType
 */
export function verifyImageMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return false;
  }

  switch (mimeType) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      );
    case 'image/gif': {
      const sig = buffer.subarray(0, 6).toString('ascii');
      return sig === 'GIF87a' || sig === 'GIF89a';
    }
    case 'image/webp':
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    default:
      return false;
  }
}
