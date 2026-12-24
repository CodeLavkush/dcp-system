import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import env from '../config/env.js';

/**
 * Issue a signed JWT with a unique JTI for revocation support.
 * @param {{ sub: string, role: string, adminId?: string }} payload
 */
export function signAccessToken(payload, options = {}) {
  const jti = crypto.randomUUID();
  const authAtMs =
    typeof options.authAtMs === 'number' && Number.isFinite(options.authAtMs)
      ? options.authAtMs
      : Date.now();
  const tokenPayload = {
    sub: payload.sub,
    role: payload.role,
    ...(payload.adminId ? { adminId: payload.adminId } : {}),
    jti,
    authAtMs,
  };

  const expiresIn = options.expiresIn ?? env.JWT_EXPIRES_IN;
  const secret = options.secret ?? env.JWT_SECRET;

  const token = jwt.sign(tokenPayload, secret, {
    algorithm: 'HS256',
    expiresIn,
    issuer: 'dcp-api',
  });

  return { token, jti };
}

export function verifyAccessToken(token, options = {}) {
  const secret = options.secret ?? env.JWT_SECRET;
  return jwt.verify(token, secret, {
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
