import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeProductionDbCredentials } from '../config/env.js';
import { connectDB, disconnectDB, prisma } from '../db/index.js';
import { resolveDatabaseUrl } from '../utils/databaseUrl.js';
import { runSeed } from './seed.js';

export function resolveInitDbConfig(sourceEnv = process.env) {
  const isProduction = sourceEnv.NODE_ENV === 'production';
  const resolvedDatabaseUrl = resolveDatabaseUrl(sourceEnv);

  assertSafeProductionDbCredentials({
    databaseUrl: resolvedDatabaseUrl,
    postgresPassword: sourceEnv.POSTGRES_PASSWORD,
    nodeEnv: sourceEnv.NODE_ENV,
  });

  const seedOnEmpty = sourceEnv.SEED_ON_EMPTY === 'true';
  const allowProductionSeed = sourceEnv.ALLOW_PRODUCTION_SEED === 'true';

  if (isProduction && seedOnEmpty && !allowProductionSeed) {
    throw new Error(
      'Refusing to seed development demo accounts in production without explicit ALLOW_PRODUCTION_SEED=true opt-in.'
    );
  }

  return {
    isProduction,
    shouldSeed: isProduction ? seedOnEmpty && allowProductionSeed : seedOnEmpty,
  };
}

export async function initDatabase(sourceEnv = process.env, deps = {}) {
  const db = deps.prisma || prisma;
  const seedFn = deps.runSeed || runSeed;
  const config = resolveInitDbConfig(sourceEnv);

  const [studentCount, workerCount, roomCount] = await Promise.all([
    db.student.count(),
    db.worker.count(),
    db.room.count(),
  ]);
  const existingRecords = studentCount + workerCount + roomCount;

  if (existingRecords > 0) {
    return { action: 'skipped_existing_data', existingRecords };
  }

  if (config.shouldSeed) {
    await seedFn();
    return { action: 'seeded_demo_data' };
  }

  return { action: 'schema_ready_no_seed' };
}

async function main() {
  await connectDB();
  const result = await initDatabase(process.env);
  if (result.action === 'skipped_existing_data') {
    console.log('Database already contains data; skipping seed.');
  } else if (result.action === 'seeded_demo_data') {
    console.log('Empty database detected; initial demo seed completed.');
  } else {
    console.log(
      'Database schema ready; no initial seed requested (Admin authenticates via ADMIN_SECRET_CODE).'
    );
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isDirectEntry) {
  main()
    .catch((err) => {
      console.error('Database initialization failed:', err.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await disconnectDB();
    });
}
