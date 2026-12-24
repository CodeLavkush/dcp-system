import { connectDB, disconnectDB, prisma } from '../db/index.js';
import { hashSecret } from '../utils/password.js';

function getSecretFromArgsOrEnv() {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--secret');
  if (idx !== -1 && args[idx + 1]) {
    return args[idx + 1];
  }
  return process.env.ADMIN_SECRET_CODE || '';
}

async function main() {
  const secretCode = getSecretFromArgsOrEnv().trim();
  if (!secretCode || secretCode.length < 8) {
    console.error(
      'Usage: pnpm admin:provision -- --secret <min-8-char-secret> (or set ADMIN_SECRET_CODE env var)'
    );
    process.exitCode = 1;
    return;
  }

  await connectDB();
  const hashed = await hashSecret(secretCode, {
    label: 'Admin secret code',
    minLength: 8,
  });
  const admin = await prisma.admin.create({
    data: {
      secret_code: hashed,
    },
  });

  console.log('Admin provisioned successfully.');
  console.log(`Admin ID: ${admin.id}`);
}

main()
  .catch((err) => {
    console.error('Failed to provision admin:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
