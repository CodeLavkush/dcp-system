import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { connectDB, disconnectDB, prisma } from '../db/index.js';
import { hashSecret } from '../utils/password.js';

export async function runSeed() {
  await prisma.escalation_config.upsert({
    where: { singleton_key: 1 },
    update: {
      middle_level: process.env.SEED_MIDDLE_EMAIL || 'hod@example.com',
      top_level: process.env.SEED_TOP_EMAIL || 'principal@example.com',
      issue_duration: BigInt(Number(process.env.SEED_ISSUE_DURATION || 86400)),
    },
    create: {
      singleton_key: 1,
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
      first_name: 'Suresh',
      last_name: 'Nair',
      email: 'technician@dcp.local',
      password: workerPassword,
      role: 'TECHNICIAN',
    },
  });

  const existingRooms = await prisma.room.count();

  if (existingRooms === 0) {
    await prisma.room.createMany({
      data: [
        {
          room_no: 101,
          room_type: 'CLASSROOM',
          floor_no: 1,
          building_type: 'NEW',
          worker_id: [worker1.id, worker2.id],
        },
        {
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
  console.log('Admin authentication is controlled via ADMIN_SECRET_CODE in backend/.env');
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
