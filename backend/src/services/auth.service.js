import prismaClient from '../db/index.js';
import defaultEnv, { getAdminSecretConfigError } from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import { SINGLETON_ADMIN_ID, USER_ROLES } from '../utils/constants.js';
import { getRemainingTtlSeconds, signAccessToken } from '../utils/jwt.js';
import {
  computeAdminCredentialFingerprint,
  hashSecret,
  verifySecret,
  verifyTimingSafeSecret,
} from '../utils/password.js';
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

  const hashedPassword = await hashSecret(payload.password, {
    label: 'Password',
    minLength: 8,
  });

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

  const { token } = signAccessToken(
    {
      sub: student.id,
      role: USER_ROLES.STUDENT,
    },
    {
      expiresIn: deps.env?.JWT_EXPIRES_IN,
      secret: deps.env?.JWT_SECRET,
    }
  );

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

  const { token } = signAccessToken(
    {
      sub: student.id,
      role: USER_ROLES.STUDENT,
    },
    {
      expiresIn: deps.env?.JWT_EXPIRES_IN,
      secret: deps.env?.JWT_SECRET,
    }
  );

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

  // Re-verify worker existence and password hash after bcrypt so concurrent deletion or password reset cannot issue a stale token.
  const currentWorker = await db.worker.findUnique({
    where: { id: worker.id },
    select: { id: true, password: true },
  });
  if (
    !currentWorker ||
    (currentWorker.password && currentWorker.password !== worker.password)
  ) {
    throw new ApiError(401, 'Invalid email or password');
  }

  const { token } = signAccessToken(
    {
      sub: worker.id,
      role: USER_ROLES.WORKER,
    },
    {
      expiresIn: deps.env?.JWT_EXPIRES_IN,
      secret: deps.env?.JWT_SECRET,
    }
  );

  return {
    user: formatWorker(worker, { includeAuthRole: true }),
    accessToken: token,
  };
}

export async function loginAdmin(payload, deps = {}) {
  const appEnv = deps.env || defaultEnv;
  const configError = getAdminSecretConfigError(appEnv);
  if (configError) {
    throw new ApiError(503, 'Admin authentication is not configured');
  }

  if (!verifyTimingSafeSecret(payload.secretCode, appEnv.ADMIN_SECRET_CODE)) {
    throw new ApiError(401, 'Invalid admin credentials');
  }

  const credFp = computeAdminCredentialFingerprint(
    appEnv.ADMIN_SECRET_CODE,
    appEnv.JWT_SECRET
  );

  const { token } = signAccessToken(
    {
      sub: SINGLETON_ADMIN_ID,
      role: USER_ROLES.ADMIN,
      credFp,
    },
    {
      expiresIn: appEnv.JWT_EXPIRES_IN,
      secret: appEnv.JWT_SECRET,
    }
  );

  return {
    user: formatAdmin(),
    accessToken: token,
  };
}

export async function logoutSession(user, deps = {}) {
  const blacklist = deps.tokenBlacklist || { revokeToken };
  const ttlSeconds = getRemainingTtlSeconds(user);
  if (user?.jti && ttlSeconds > 0) {
    await blacklist.revokeToken(user.jti, ttlSeconds, { env: deps.env });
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
      if (user.id !== SINGLETON_ADMIN_ID) {
        throw new ApiError(401, 'Admin session is no longer valid');
      }
      return formatAdmin();
    }
    default:
      throw new ApiError(401, 'Unsupported authentication role');
  }
}
