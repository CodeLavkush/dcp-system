import bcrypt from 'bcryptjs';
import ApiError from './ApiError.js';

const SALT_ROUNDS = 12;
export const MAX_BCRYPT_BYTES = 72;

export function getUtf8ByteLength(value) {
  return Buffer.byteLength(String(value ?? ''), 'utf8');
}

export function isWhitespaceOnlySecret(value) {
  return typeof value === 'string' && value.trim().length === 0;
}

export function getPasswordValidationError(
  plainText,
  { label = 'Password', minLength = 1 } = {}
) {
  if (typeof plainText !== 'string' || plainText.length === 0) {
    return `${label} is required`;
  }
  if (isWhitespaceOnlySecret(plainText)) {
    return `${label} cannot be blank or whitespace only`;
  }
  if (plainText.length < minLength) {
    return `${label} must be at least ${minLength} characters`;
  }
  if (getUtf8ByteLength(plainText) > MAX_BCRYPT_BYTES) {
    return `${label} cannot exceed ${MAX_BCRYPT_BYTES} UTF-8 bytes`;
  }
  return null;
}

export function assertValidSecret(plainText, options = {}) {
  const errMsg = getPasswordValidationError(plainText, options);
  if (errMsg) {
    throw new ApiError(400, errMsg);
  }
}

export async function hashSecret(plainText, options = {}) {
  assertValidSecret(plainText, {
    label: options.label || 'Password',
    minLength: options.minLength ?? 1,
  });
  return bcrypt.hash(plainText, SALT_ROUNDS);
}

export async function verifySecret(plainText, hashedValue) {
  if (
    typeof plainText !== 'string' ||
    !plainText ||
    !hashedValue ||
    isWhitespaceOnlySecret(plainText) ||
    getUtf8ByteLength(plainText) > MAX_BCRYPT_BYTES
  ) {
    return false;
  }
  return bcrypt.compare(plainText, hashedValue);
}
