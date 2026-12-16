import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { connectDB, disconnectDB, prisma } from '../db/index.js';
import { hashSecret, verifySecret } from '../utils/password.js';

async function findOrCreateDevAdmin(secretCode) {
  const admins = await prisma.admin.findMany();
  for (const admin of admins) {
    if (await verifySecret(secretCode, admin.secret_code)) {
      return admin;
    }
  }
  const hashed = await hashSecret(secretCode);
  return prisma.admin.create({
    data: { secret_code: hashed },
  });
}

export async function runSeed() {
  const adminSecret = process.env.SEED_ADMIN_SECRET || 'DCP-Admin-Dev-2026!';
  const admin = await findOrCreateDevAdmin(adminSecret);

  await prisma.escalation_config.upsert({
    where: { admin_id: admin.id },
    update: {
      middle_level: process.env.SEED_MIDDLE_EMAIL || 'hod@example.com',
      top_level: process.env.SEED_TOP_EMAIL || 'principal@example.com',
      issue_duration: BigInt(Number(process.env.SEED_ISSUE_DURATION || 86400)),
    },
    create: {
      admin_id: admin.id,
      middle_level: process.env.SEED_MIDDLE_EMAIL || 'hod@example.com',
      top_level: process.env.SEED_TOP_EMAIL || 'principal@example.com',
      issue_duration: BigInt(Number(process.env.SEED_ISSUE_DURATION || 86400)),
    },
  });

  const workerPassword = await hashSecret(
    process.env.SEED_WORKER_PASSWORD || 'WorkerPass123!'
  );

  const worker1 = await prisma.worker.upsert({
    where: { email: 'electrician@dcp.local' },
    update: {},
    create: {
      admin_id: admin.id,
      first_name: 'Ramesh',
      last_name: 'Verma',
      email: 'electrician@dcp.local',
      password: workerPassword,
      role: 'ELECTRICIAN',
    },
  });

  const worker2 = await prisma.worker.upsert({
    where: { email: 'technician@dcp.local' },
    update: {},
    create: {
      admin_id: admin.id,
      first_name: 'Suresh',
      last_name: 'Nair',
      email: 'technician@dcp.local',
      password: workerPassword,
      role: 'TECHNICIAN',
    },
  });

  const existingRooms = await prisma.room.findMany({
    where: { admin_id: admin.id },
  });

  if (existingRooms.length === 0) {
    await prisma.room.createMany({
      data: [
        {
          admin_id: admin.id,
          room_no: 101,
          room_type: 'CLASSROOM',
          floor_no: 1,
          building_type: 'NEW',
          worker_id: [worker1.id, worker2.id],
        },
        {
          admin_id: admin.id,
          room_no: 204,
          room_type: 'LAB',
          floor_no: 2,
          building_type: 'OLD',
          worker_id: [],
        },
      ],
    });
  }

  const studentPassword = await hashSecret(
    process.env.SEED_STUDENT_PASSWORD || 'StudentPass123!'
  );

  await prisma.student.upsert({
    where: { email: 'student@dcp.local' },
    update: {},
    create: {
      first_name: 'Aarav',
      last_name: 'Sharma',
      email: 'student@dcp.local',
      password: studentPassword,
      roll_no: 101,
      department: 'SCIENCE',
      course: 'BSCIIT',
    },
  });

  console.log('Development seed completed.');
  console.log(`Admin ID: ${admin.id}`);
  console.log('Seeded Student: student@dcp.local');
  console.log('Seeded Workers: electrician@dcp.local, technician@dcp.local');
}

const isDirectEntry =
  Boolean(process.argv[1]) &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isDirectEntry) {
  connectDB()
    .then(() => runSeed())
    .catch((err) => {
      console.error('Seed failed:', err.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await disconnectDB();
    });
}
