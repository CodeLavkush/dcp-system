import 'dotenv/config';
import { defineConfig } from 'prisma/config';

function resolvePrismaDatabaseUrl(envVars = process.env) {
  const explicitUrl = String(envVars.DATABASE_URL ?? '').trim();
  if (explicitUrl) {
    try {
      const parsed = new URL(explicitUrl);
      if (parsed.hostname && !parsed.hash && parsed.pathname && parsed.pathname !== '/') {
        return parsed.href;
      }
    } catch {
      // Handle unencoded reserved chars (@, #, /, ?) in explicit DATABASE_URL passwords
    }
    const match =
      /^(postgres(?:ql)?:\/\/)([^:@/?#\s]+)(?::([\s\S]*))?@(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::(\d+))?(?:\/([^?#\s]+))?(\?[^#\s]*)?$/i.exec(
        explicitUrl
      );
    if (match) {
      const [, scheme, rawUser, rawPassword, host, port, rawDb, query = ''] = match;
      const encodedUser = encodeURIComponent(rawUser);
      const encodedPass = rawPassword !== undefined ? `:${encodeURIComponent(rawPassword)}` : '';
      const safePort = port ? `:${port}` : '';
      const dbSegment = rawDb ? `/${encodeURIComponent(rawDb)}` : '';
      return `${scheme.toLowerCase()}${encodedUser}${encodedPass}@${host}${safePort}${dbSegment}${query}`;
    }
    return explicitUrl;
  }

  if (envVars.POSTGRES_HOST || envVars.POSTGRES_DB || envVars.POSTGRES_USER || envVars.POSTGRES_PASSWORD !== undefined) {
    const user = encodeURIComponent(String(envVars.POSTGRES_USER || 'postgres'));
    const pass =
      envVars.POSTGRES_PASSWORD !== undefined && String(envVars.POSTGRES_PASSWORD) !== ''
        ? `:${encodeURIComponent(String(envVars.POSTGRES_PASSWORD))}`
        : '';
    const host = envVars.POSTGRES_HOST || 'localhost';
    const port = envVars.POSTGRES_PORT || '5432';
    const db = encodeURIComponent(String(envVars.POSTGRES_DB || 'dcp_system'));
    return `postgresql://${user}${pass}@${host}:${port}/${db}?schema=public`;
  }

  return '';
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: resolvePrismaDatabaseUrl(process.env),
  },
});
