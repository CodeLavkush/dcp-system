import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;

export async function hashSecret(plainText) {
  return bcrypt.hash(plainText, SALT_ROUNDS);
}

export async function verifySecret(plainText, hashedValue) {
  if (!plainText || !hashedValue) {
    return false;
  }
  return bcrypt.compare(plainText, hashedValue);
}
