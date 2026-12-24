import env from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import {
  extractAuthTokenWithSource,
  getRequestEnv,
} from './auth.middleware.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const PUBLIC_AUTH_PATHS = new Set([
  '/auth/student/register',
  '/auth/student/login',
  '/auth/worker/login',
  '/auth/admin/login',
]);

function normalizeOrigin(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.origin || parsed.origin === 'null') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function buildTrustedOrigins(appEnv) {
  const trusted = new Set();
  const candidates = [
    ...(Array.isArray(appEnv.CORS_ORIGINS) ? appEnv.CORS_ORIGINS : []),
    appEnv.FRONTEND_URL,
    appEnv.APP_URL,
  ];

  for (const candidate of candidates) {
    if (!candidate || candidate === '*') {
      continue;
    }
    const normalized = normalizeOrigin(candidate);
    if (normalized) {
      trusted.add(normalized);
    }
  }

  return trusted;
}

/**
 * Protect cookie-authenticated mutating routes against CSRF.
 * Explicit Bearer-token requests and public login/register entrypoints remain unaffected.
 * @param {ReturnType<import('../config/env.js').loadEnv>} [configEnv]
 */
export function createCsrfMiddleware(configEnv = env) {
  return (req, _res, next) => {
    const appEnv = getRequestEnv(req, configEnv);
    const method = String(req.method || 'GET').toUpperCase();

    if (!STATE_CHANGING_METHODS.has(method)) {
      return next();
    }

    const trustedOrigins = buildTrustedOrigins(appEnv);
    const originHeader = req.get('origin');
    const refererHeader = req.get('referer');
    const secFetchSite = String(req.get('sec-fetch-site') || '')
      .trim()
      .toLowerCase();

    const normalizedPath =
      String(req.path || '/')
        .trim()
        .toLowerCase()
        .replace(/\/+$/, '') || '/';
    if (PUBLIC_AUTH_PATHS.has(normalizedPath)) {
      if (originHeader !== undefined) {
        const normalizedOrigin = normalizeOrigin(originHeader);
        if (!normalizedOrigin || !trustedOrigins.has(normalizedOrigin)) {
          return next(
            new ApiError(403, 'CSRF validation failed: untrusted request origin')
          );
        }
        return next();
      }
      if (refererHeader !== undefined) {
        const normalizedRefererOrigin = normalizeOrigin(refererHeader);
        if (
          !normalizedRefererOrigin ||
          !trustedOrigins.has(normalizedRefererOrigin)
        ) {
          return next(
            new ApiError(
              403,
              'CSRF validation failed: untrusted request referer'
            )
          );
        }
        return next();
      }
      if (secFetchSite === 'cross-site') {
        return next(
          new ApiError(403, 'CSRF validation failed: cross-site request blocked')
        );
      }
      return next();
    }

    const { source } = extractAuthTokenWithSource(req, appEnv);
    if (source !== 'cookie') {
      return next();
    }

    const requestedWith = req.get('x-requested-with');
    if (
      !requestedWith ||
      requestedWith.trim().toLowerCase() !== 'xmlhttprequest'
    ) {
      return next(
        new ApiError(
          403,
          'CSRF validation failed: missing or invalid X-Requested-With header'
        )
      );
    }

    if (originHeader !== undefined) {
      const normalizedOrigin = normalizeOrigin(originHeader);
      if (!normalizedOrigin || !trustedOrigins.has(normalizedOrigin)) {
        return next(
          new ApiError(403, 'CSRF validation failed: untrusted request origin')
        );
      }
      return next();
    }

    if (refererHeader !== undefined) {
      const normalizedRefererOrigin = normalizeOrigin(refererHeader);
      if (
        !normalizedRefererOrigin ||
        !trustedOrigins.has(normalizedRefererOrigin)
      ) {
        return next(
          new ApiError(403, 'CSRF validation failed: untrusted request referer')
        );
      }
      return next();
    }

    return next(
      new ApiError(
        403,
        'CSRF validation failed: missing request origin or referer'
      )
    );
  };
}

export default createCsrfMiddleware;
