import { connectDB, disconnectDB, prisma } from '../db/index.js';
import { hashSecret } from '../utils/password.js';
import { runSeed } from './seed.js';

async function main() {
  await connectDB();

  const existingAdmins = await prisma.admin.count();
  if (existingAdmins > 0) {
    console.log('Database already initialized; skipping seed.');
    return;
  }

  const seedOnEmpty = process.env.SEED_ON_EMPTY !== 'false';
  if (seedOnEmpty) {
    console.log('Empty database detected; running initial seed...');
    await runSeed();
    return;
  }

  const adminSecret = process.env.ADMIN_SECRET_CODE;
  if (adminSecret && adminSecret.trim().length >= 8) {
    const hashed = await hashSecret(adminSecret.trim());
    const admin = await prisma.admin.create({ data: { secret_code: hashed } });
    console.log(`Initial Admin provisioned. Admin ID: ${admin.id}`);
  } else {
    console.log('Database schema ready; no initial seed requested.');
  }
}

main()
  .catch((err) => {
    console.error('Database initialization failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
