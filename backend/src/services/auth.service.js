import prismaClient from '../db/index.js';
import ApiError from '../utils/ApiError.js';
import { USER_ROLES } from '../utils/constants.js';
import { getRemainingTtlSeconds, signAccessToken } from '../utils/jwt.js';
import { hashSecret, verifySecret } from '../utils/password.js';
import {
  formatAdmin,
  formatStudent,
  formatWorker,
} from '../models/projections.js';
import { revokeToken } from './tokenBlacklist.service.js';

export async function registerStudent(payload, deps = {}) {
  const db = deps.prisma || prismaClient;
  const email = payload.email.toLowerCase().trim();

  const existing = await db.student.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) {
    throw new ApiError(409, 'A student account with this email already exists');
  }

  const hashedPassword = await hashSecret(payload.password);

  const student = await db.student.create({
    data: {
      first_name: payload.firstName,
      last_name: payload.lastName,
      email,
      password: hashedPassword,
      roll_no: payload.rollNo ?? 0,
      department: payload.department ?? null,
      course: payload.course ?? null,
    },
  });

  const { token } = signAccessToken({
    sub: student.id,
    role: USER_ROLES.STUDENT,
  });

  return {
    user: formatStudent(student),
    accessToken: token,
  };
}

export async function loginStudent(payload, deps = {}) {
  const db = deps.prisma || prismaClient;
  const email = payload.email.toLowerCase().trim();

  const student = await db.student.findUnique({
    where: { email },
  });

  if (!student || !(await verifySecret(payload.password, student.password))) {
    throw new ApiError(401, 'Invalid email or password');
  }

  const { token } = signAccessToken({
    sub: student.id,
    role: USER_ROLES.STUDENT,
  });

  return {
    user: formatStudent(student),
    accessToken: token,
  };
}

export async function loginWorker(payload, deps = {}) {
  const db = deps.prisma || prismaClient;
  const email = payload.email.toLowerCase().trim();

  const worker = await db.worker.findUnique({
    where: { email },
  });

  if (!worker || !(await verifySecret(payload.password, worker.password))) {
    throw new ApiError(401, 'Invalid email or password');
  }

  const { token } = signAccessToken({
    sub: worker.id,
    role: USER_ROLES.WORKER,
    adminId: worker.admin_id,
  });

  return {
    user: formatWorker(worker, { includeAuthRole: true }),
    accessToken: token,
  };
}

export async function loginAdmin(payload, deps = {}) {
  const db = deps.prisma || prismaClient;
  let matchedAdmin = null;

  if (payload.adminId) {
    const admin = await db.admin.findUnique({
      where: { id: payload.adminId },
      select: { id: true, secret_code: true },
    });
    if (admin && (await verifySecret(payload.secretCode, admin.secret_code))) {
      matchedAdmin = admin;
    }
  } else {
    const admins = await db.admin.findMany({
      select: { id: true, secret_code: true },
    });
    for (const admin of admins) {
      if (await verifySecret(payload.secretCode, admin.secret_code)) {
        matchedAdmin = admin;
        break;
      }
    }
  }

  if (!matchedAdmin) {
    throw new ApiError(401, 'Invalid admin credentials');
  }

  const { token } = signAccessToken({
    sub: matchedAdmin.id,
    role: USER_ROLES.ADMIN,
  });

  return {
    user: formatAdmin(matchedAdmin),
    accessToken: token,
  };
}

export async function logoutSession(user, deps = {}) {
  const blacklist = deps.tokenBlacklist || { revokeToken };
  const ttlSeconds = getRemainingTtlSeconds(user);
  if (user?.jti && ttlSeconds > 0) {
    await blacklist.revokeToken(user.jti, ttlSeconds);
  }
  return { loggedOut: true };
}

export async function getCurrentUser(user, deps = {}) {
  const db = deps.prisma || prismaClient;

  if (!user?.id || !user?.role) {
    throw new ApiError(401, 'Authentication required');
  }

  switch (user.role) {
    case USER_ROLES.STUDENT: {
      const student = await db.student.findUnique({
        where: { id: user.id },
      });
      if (!student) {
        throw new ApiError(401, 'Student account no longer exists');
      }
      return formatStudent(student);
    }
    case USER_ROLES.WORKER: {
      const worker = await db.worker.findUnique({
        where: { id: user.id },
      });
      if (!worker) {
        throw new ApiError(401, 'Worker account no longer exists');
      }
      return formatWorker(worker, { includeAuthRole: true });
    }
    case USER_ROLES.ADMIN: {
      const admin = await db.admin.findUnique({
        where: { id: user.id },
      });
      if (!admin) {
        throw new ApiError(401, 'Admin account no longer exists');
      }
      return formatAdmin(admin);
    }
    default:
      throw new ApiError(401, 'Unsupported authentication role');
  }
}
