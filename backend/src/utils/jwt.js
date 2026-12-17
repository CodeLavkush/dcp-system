import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import env from '../config/env.js';

/**
 * Issue a signed JWT with a unique JTI for revocation support.
 * @param {{ sub: string, role: string, adminId?: string }} payload
 */
export function signAccessToken(payload) {
  const jti = crypto.randomUUID();
  const tokenPayload = {
    sub: payload.sub,
    role: payload.role,
    ...(payload.adminId ? { adminId: payload.adminId } : {}),
    jti,
  };

  const token = jwt.sign(tokenPayload, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_EXPIRES_IN,
    issuer: 'dcp-api',
  });

  return { token, jti };
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_SECRET, {
    algorithms: ['HS256'],
    issuer: 'dcp-api',
  });
}

export function getRemainingTtlSeconds(decodedToken) {
  if (!decodedToken || typeof decodedToken.exp !== 'number') {
    return 0;
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  return Math.max(0, decodedToken.exp - nowSeconds);
}
