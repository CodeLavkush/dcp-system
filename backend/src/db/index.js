import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import pg from 'pg';
import { resolveDatabaseUrl } from '../utils/databaseUrl.js';

const globalForPrisma = globalThis;

function createPrismaClient() {
  const connectionString = resolveDatabaseUrl(process.env);
  const pool = new pg.Pool({
    connectionString,
  });

  const adapter = new PrismaPg(pool, {
    disposeExternalPool: true,
  });

  const client = new PrismaClient({
    adapter,
    log:
      process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

  return { client, pool };
}

const instance =
  globalForPrisma.__dcpPrisma ??
  (globalForPrisma.__dcpPrisma = createPrismaClient());

export const prisma = instance.client;
export const pool = instance.pool;

export async function connectDB() {
  if (!resolveDatabaseUrl(process.env)) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  return prisma;
}

export async function disconnectDB() {
  await prisma.$disconnect();
}

export default prisma;
