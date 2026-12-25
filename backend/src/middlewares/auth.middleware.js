import ApiError from '../utils/ApiError.js';
import { SINGLETON_ADMIN_ID, USER_ROLES } from '../utils/constants.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { verifyAdminCredentialFingerprint } from '../utils/password.js';
import env from '../config/env.js';
import * as defaultTokenBlacklist from '../services/tokenBlacklist.service.js';

export function getRequestEnv(req, fallbackEnv = env) {
  return req?.app?.locals?.env || fallbackEnv;
}

/**
 * Resolve authentication token and its exact transport source (`bearer` vs `cookie`).
 * Explicit Bearer headers never fall back to cookie authentication.
 */
export function extractAuthTokenWithSource(req, fallbackEnv = env) {
  const appEnv = getRequestEnv(req, fallbackEnv);
  const authHeader = req.headers?.authorization;

  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1].trim()) {
      return {
        source: 'bearer',
        token: match[1].trim(),
      };
    }
  }

  if (req.cookies && req.cookies[appEnv.COOKIE_NAME]) {
    return {
      source: 'cookie',
      token: req.cookies[appEnv.COOKIE_NAME],
    };
  }

  return {
    source: null,
    token: null,
  };
}

export async function authenticate(req, _res, next) {
  try {
    const appEnv = getRequestEnv(req);
    const { token, source } = extractAuthTokenWithSource(req, appEnv);
    if (!token) {
      throw new ApiError(401, 'Authentication required');
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token, { secret: appEnv.JWT_SECRET });
    } catch {
      throw new ApiError(401, 'Invalid or expired authentication token');
    }

    if (!decoded?.sub || !decoded?.role || !decoded?.jti) {
      throw new ApiError(401, 'Invalid or expired authentication token');
    }

    if (decoded.role === USER_ROLES.ADMIN) {
      if (decoded.sub !== SINGLETON_ADMIN_ID) {
        throw new ApiError(401, 'Session is no longer valid; please sign in again');
      }
      if (
        !appEnv.ADMIN_SECRET_CODE ||
        !verifyAdminCredentialFingerprint(
          decoded.credFp,
          appEnv.ADMIN_SECRET_CODE,
          appEnv.JWT_SECRET
        )
      ) {
        throw new ApiError(
          401,
          'Admin credentials changed; please sign in again'
        );
      }
    }

    const tokenBlacklistSvc =
      req.app?.locals?.services?.tokenBlacklist || defaultTokenBlacklist;
    if (await tokenBlacklistSvc.isTokenRevoked(decoded.jti, { env: appEnv })) {
      throw new ApiError(401, 'Session has been logged out');
    }

    const tokenIssuedMs =
      typeof decoded.authAtMs === 'number'
        ? decoded.authAtMs
        : typeof decoded.iat === 'number'
          ? decoded.iat * 1000
          : 0;
    if (
      typeof tokenBlacklistSvc.isUserSessionRevoked === 'function' &&
      (await tokenBlacklistSvc.isUserSessionRevoked(
        decoded.role,
        decoded.sub,
        tokenIssuedMs,
        { env: appEnv }
      ))
    ) {
      throw new ApiError(401, 'Session has been invalidated; please sign in again');
    }

    req.user = {
      id: decoded.sub,
      role: decoded.role,
      jti: decoded.jti,
      exp: decoded.exp,
      authAtMs: tokenIssuedMs,
      authSource: source,
    };
    req.token = token;

    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new ApiError(
          403,
          `Access denied. Required role: ${allowedRoles.join(' or ')}`
        )
      );
    }
    return next();
  };
}
