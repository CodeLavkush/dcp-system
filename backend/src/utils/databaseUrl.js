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

function formatHost(host) {
  const trimmed = String(host || 'localhost').trim();
  if (!trimmed) {
    return 'localhost';
  }
  if (trimmed.includes(':') && !trimmed.startsWith('[')) {
    return `[${trimmed}]`;
  }
  return trimmed;
}

/**
 * Construct a valid PostgreSQL connection string with RFC 3986 encoding for credentials.
 */
export function buildPostgresDatabaseUrl({
  user = 'postgres',
  password = '',
  host = 'localhost',
  port = 5432,
  database = 'dcp_system',
  schema = 'public',
} = {}) {
  const encodedUser = encodeURIComponent(String(user || 'postgres'));
  const hasPassword = password !== undefined && password !== null && String(password) !== '';
  const encodedPass = hasPassword ? `:${encodeURIComponent(String(password))}` : '';
  const safeHost = formatHost(host);
  const safePort = port ? `:${String(port).trim()}` : '';
  const encodedDb = encodeURIComponent(String(database || 'dcp_system'));
  const query = schema ? `?schema=${encodeURIComponent(String(schema))}` : '';
  return `postgresql://${encodedUser}${encodedPass}@${safeHost}${safePort}/${encodedDb}${query}`;
}

/**
 * Safely parse and normalize a PostgreSQL connection URL, percent-encoding
 * unencoded reserved characters (@, #, /, ?) inside the password when present.
 */
export function normalizeDatabaseUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return '';
  }

  let hasUnencodedReservedPassChars = false;
  try {
    const parsed = new URL(trimmed);
    const isPostgresScheme =
      parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:';
    if (
      isPostgresScheme &&
      parsed.hostname &&
      !parsed.hash &&
      parsed.pathname &&
      parsed.pathname !== '/'
    ) {
      return parsed.href;
    }
    hasUnencodedReservedPassChars = isPostgresScheme;
  } catch {
    hasUnencodedReservedPassChars = /^postgres(?:ql)?:\/\//i.test(trimmed);
  }

  if (hasUnencodedReservedPassChars) {
    const structuredMatch =
      /^(postgres(?:ql)?:\/\/)([^:@/?#\s]+)(?::([\s\S]*))?@(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::(\d+))?(?:\/([^?#\s]+))?(\?[^#\s]*)?$/i.exec(
        trimmed
      );
    if (structuredMatch) {
      const [, scheme, rawUser, rawPassword, host, port, rawDb, query = ''] =
        structuredMatch;
      const encodedUser = encodeURIComponent(safeDecodeURIComponent(rawUser));
      const encodedPass =
        rawPassword !== undefined
          ? `:${encodeURIComponent(rawPassword)}`
          : '';
      const safePort = port ? `:${port}` : '';
      const dbSegment = rawDb ? `/${encodeURIComponent(safeDecodeURIComponent(rawDb))}` : '';
      const normalized = `${scheme.toLowerCase()}${encodedUser}${encodedPass}@${host}${safePort}${dbSegment}${query}`;
      new URL(normalized);
      return normalized;
    }
  }

  throw new Error('DATABASE_URL must be a valid URL in production.');
}

/**
 * Extract decoded password from a PostgreSQL connection URL safely.
 */
export function extractDatabasePassword(rawUrl) {
  const normalized = normalizeDatabaseUrl(rawUrl);
  if (!normalized) {
    return '';
  }
  const parsed = new URL(normalized);
  return safeDecodeURIComponent(parsed.password || '');
}

/**
 * Resolve DATABASE_URL from an explicit URL or component POSTGRES_* variables.
 */
export function resolveDatabaseUrl(sourceEnv = process.env) {
  const explicitUrl = String(sourceEnv?.DATABASE_URL ?? '').trim();
  if (explicitUrl) {
    return normalizeDatabaseUrl(explicitUrl);
  }

  if (
    sourceEnv?.POSTGRES_HOST ||
    sourceEnv?.POSTGRES_PASSWORD !== undefined ||
    sourceEnv?.POSTGRES_DB ||
    sourceEnv?.POSTGRES_USER
  ) {
    return buildPostgresDatabaseUrl({
      user: sourceEnv.POSTGRES_USER || 'postgres',
      password: sourceEnv.POSTGRES_PASSWORD ?? '',
      host: sourceEnv.POSTGRES_HOST || 'localhost',
      port: sourceEnv.POSTGRES_PORT || 5432,
      database: sourceEnv.POSTGRES_DB || 'dcp_system',
      schema: sourceEnv.POSTGRES_SCHEMA || 'public',
    });
  }

  return '';
}
