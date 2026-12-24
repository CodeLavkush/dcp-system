function safeDecodeURIComponent(value) {
  if (typeof value !== 'string') {
    return '';
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Safely parse and normalize a Redis connection URL (`redis://` or `rediss://`),
 * percent-encoding unencoded reserved characters (@, #, /, ?) inside the password when present.
 */
export function normalizeRedisUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return 'redis://localhost:6379';
  }

  let hasUnencodedReservedPassChars = false;
  try {
    const parsed = new URL(trimmed);
    const isRedisScheme =
      parsed.protocol === 'redis:' || parsed.protocol === 'rediss:';
    if (isRedisScheme && parsed.hostname && !parsed.hash) {
      return parsed.href;
    }
    hasUnencodedReservedPassChars = isRedisScheme;
  } catch {
    hasUnencodedReservedPassChars = /^rediss?:\/\//i.test(trimmed);
  }

  if (hasUnencodedReservedPassChars) {
    const structuredMatch =
      /^(rediss?:\/\/)([^:@/?#\s]*):([\s\S]*)@(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::(\d+))?(\/\d+)?(\?[^#\s]*)?$/i.exec(
        trimmed
      );
    if (structuredMatch) {
      const [
        ,
        scheme,
        rawUser,
        rawPassword,
        host,
        port,
        dbPath = '',
        query = '',
      ] = structuredMatch;
      const encodedUser = encodeURIComponent(safeDecodeURIComponent(rawUser));
      const encodedPass = encodeURIComponent(rawPassword);
      const safePort = port ? `:${port}` : '';
      const normalized = `${scheme.toLowerCase()}${encodedUser}:${encodedPass}@${host}${safePort}${dbPath}${query}`;
      new URL(normalized);
      return normalized;
    }
  }

  throw new Error('REDIS_URL must be a valid redis:// or rediss:// URL.');
}

/**
 * Extract decoded password from a Redis connection URL safely.
 */
export function extractRedisPassword(rawUrl) {
  const normalized = normalizeRedisUrl(rawUrl);
  if (!normalized) {
    return '';
  }
  const parsed = new URL(normalized);
  return safeDecodeURIComponent(parsed.password || '');
}

/**
 * Combine REDIS_URL and optional REDIS_PASSWORD cleanly without breaking special characters.
 */
export function resolveRedisUrl({
  redisUrl = 'redis://localhost:6379',
  redisPassword = '',
} = {}) {
  const normalizedUrl = normalizeRedisUrl(redisUrl);
  const explicitPassword =
    redisPassword !== undefined && redisPassword !== null
      ? String(redisPassword)
      : '';

  if (explicitPassword === '') {
    return normalizedUrl;
  }

  const parsed = new URL(normalizedUrl);
  const embeddedPassword = safeDecodeURIComponent(parsed.password || '');
  if (embeddedPassword && embeddedPassword !== explicitPassword) {
    throw new Error(
      'Conflicting Redis credentials: REDIS_URL embedded password does not match REDIS_PASSWORD.'
    );
  }

  parsed.password = encodeURIComponent(explicitPassword);
  return parsed.href;
}
