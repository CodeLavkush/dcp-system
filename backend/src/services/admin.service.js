import prismaClient from '../db/index.js';
import ApiError from '../utils/ApiError.js';
import { hashSecret } from '../utils/password.js';
import {
  formatEscalationConfig,
  formatRoom,
  formatWorker,
  WORKER_SAFE_SELECT,
} from '../models/projections.js';
import {
  addWorkType,
  appendHistoryEvent,
  deleteWorkerWorkTypes,
  getManyWorkerWorkTypes,
  getWorkerWorkTypes,
  listWorkTypes,
  removeWorkType,
  setWorkerWorkTypes,
  updateIssueMetadata,
} from './issueMetadata.service.js';
import { revokeUserSessionsBefore } from './tokenBlacklist.service.js';
import {
  SINGLETON_ADMIN_ID,
  USER_ROLES,
  WORKFLOW_STATES,
} from '../utils/constants.js';
import logger from '../utils/logger.js';

async function validateWorkerIds(db, workerIds = []) {
  const uniqueIds = [...new Set(workerIds)];
  if (uniqueIds.length === 0) {
    return [];
  }

  const workers = await db.worker.findMany({
    where: {
      id: { in: uniqueIds },
    },
    select: WORKER_SAFE_SELECT,
  });

  if (workers.length !== uniqueIds.length) {
    const foundSet = new Set(workers.map((w) => w.id));
    const invalidIds = uniqueIds.filter((id) => !foundSet.has(id));
    throw new ApiError(
      400,
      `Invalid workerIds: ${invalidIds.join(', ')}`
    );
  }

  return uniqueIds;
}

// ============================================================================
// WORKERS MANAGEMENT
// ============================================================================

export async function listAdminWorkTypes(deps = {}) {
  const metadata = deps.metadataService || { listWorkTypes };
  return metadata.listWorkTypes({ env: deps.env });
}

export async function createAdminWorkType(payload, deps = {}) {
  const metadata = deps.metadataService || { addWorkType };
  return metadata.addWorkType(payload, { env: deps.env });
}

export async function deleteAdminWorkType(workTypeId, deps = {}) {
  const db = deps.prisma || prismaClient;
  const metadata = deps.metadataService || {
    removeWorkType,
    getManyWorkerWorkTypes,
    setWorkerWorkTypes,
  };

  const removed = await metadata.removeWorkType(workTypeId, { env: deps.env });

  const workers = await db.worker.findMany({ select: { id: true } });
  if (workers.length > 0) {
    const workerIds = workers.map((w) => w.id);
    const workTypeMap = await metadata.getManyWorkerWorkTypes(workerIds, {
      env: deps.env,
    });
    for (const id of workerIds) {
      const current = workTypeMap.get(id) || [];
      const next = current.filter(
        (wt) => wt.toLowerCase() !== removed.name.toLowerCase()
      );
      if (next.length !== current.length) {
        await metadata.setWorkerWorkTypes(id, next, { env: deps.env });
      }
    }
  }

  return { deletedWorkTypeId: workTypeId, name: removed.name };
}

export async function listAdminWorkers(deps = {}) {
  const db = deps.prisma || prismaClient;
  const metadata = deps.metadataService || { getManyWorkerWorkTypes };

  const [workers, rooms] = await Promise.all([
    db.worker.findMany({
      select: WORKER_SAFE_SELECT,
      orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }],
    }),
    db.room.findMany({
      select: {
        id: true,
        room_no: true,
        room_type: true,
        floor_no: true,
        building_type: true,
        worker_id: true,
      },
    }),
  ]);

  const workTypesMap = await metadata.getManyWorkerWorkTypes(
    workers.map((w) => w.id),
    { env: deps.env }
  );

  return workers.map((worker) => {
    const assignedRooms = rooms
      .filter((room) => Array.isArray(room.worker_id) && room.worker_id.includes(worker.id))
      .map((room) => ({
        id: room.id,
        roomNo: room.room_no ?? null,
        roomType: room.room_type,
        floorNo: room.floor_no,
        buildingType: room.building_type ?? null,
      }));

    return {
      ...formatWorker(worker, {
        workTypes: workTypesMap.get(worker.id) || [],
      }),
      assignedRooms,
    };
  });
}

export async function createWorker(payload, deps = {}) {
  const db = deps.prisma || prismaClient;
  const metadata = deps.metadataService || { setWorkerWorkTypes };
  const email = payload.email.toLowerCase().trim();

  const existing = await db.worker.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) {
    throw new ApiError(409, 'A worker with this email already exists');
  }

  const hashedPassword = await hashSecret(payload.password, {
    label: 'Password',
    minLength: 8,
  });

  const worker = await db.worker.create({
    data: {
      first_name: payload.firstName,
      last_name: payload.lastName,
      email,
      password: hashedPassword,
      role: payload.role ?? null,
    },
    select: WORKER_SAFE_SELECT,
  });

  const workTypes = await metadata.setWorkerWorkTypes(
    worker.id,
    payload.workTypes || [],
    { env: deps.env }
  );

  return formatWorker(worker, { workTypes });
}

export async function updateWorker(workerId, payload, deps = {}) {
  const db = deps.prisma || prismaClient;
  const blacklist = deps.tokenBlacklist || { revokeUserSessionsBefore };
  const metadata = deps.metadataService || {
    getWorkerWorkTypes,
    setWorkerWorkTypes,
  };

  const existing = await db.worker.findUnique({
    where: { id: workerId },
  });
  if (!existing) {
    throw new ApiError(404, 'Worker not found');
  }

  if (payload.email && payload.email.toLowerCase().trim() !== existing.email) {
    const emailConflict = await db.worker.findUnique({
      where: { email: payload.email.toLowerCase().trim() },
      select: { id: true },
    });
    if (emailConflict) {
      throw new ApiError(409, 'A worker with this email already exists');
    }
  }

  const data = {
    ...(payload.firstName !== undefined ? { first_name: payload.firstName } : {}),
    ...(payload.lastName !== undefined ? { last_name: payload.lastName } : {}),
    ...(payload.email !== undefined ? { email: payload.email.toLowerCase().trim() } : {}),
    ...(payload.role !== undefined ? { role: payload.role } : {}),
    ...(payload.password !== undefined
      ? {
          password: await hashSecret(payload.password, {
            label: 'Password',
            minLength: 8,
          }),
        }
      : {}),
  };

  if (payload.password !== undefined) {
    // Establish session revocation cutoff BEFORE mutating PostgreSQL so a Redis outage aborts safely before password change commits.
    await blacklist.revokeUserSessionsBefore(
      USER_ROLES.WORKER,
      workerId,
      Date.now(),
      { env: deps.env }
    );
  }

  const updated = await db.worker.update({
    where: { id: workerId },
    data,
    select: WORKER_SAFE_SELECT,
  });

  if (payload.password !== undefined) {
    // Advance cutoff past DB commit to close any in-flight login overlap; pre-commit cutoff already guards prior sessions.
    await blacklist
      .revokeUserSessionsBefore(USER_ROLES.WORKER, workerId, Date.now(), {
        env: deps.env,
      })
      .catch((err) => {
        logger.warn('Post-commit worker session cutoff refresh failed', {
          workerId,
          error: err?.message,
        });
      });
  }

  const workTypes =
    payload.workTypes !== undefined
      ? await metadata.setWorkerWorkTypes(workerId, payload.workTypes, {
          env: deps.env,
        })
      : await metadata.getWorkerWorkTypes(workerId, { env: deps.env });

  return formatWorker(updated, { workTypes });
}

export async function deleteWorker(workerId, deps = {}) {
  const db = deps.prisma || prismaClient;
  const blacklist = deps.tokenBlacklist || { revokeUserSessionsBefore };
  const metadata = deps.metadataService || {
    appendHistoryEvent,
    deleteWorkerWorkTypes,
    updateIssueMetadata,
  };

  const existing = await db.worker.findUnique({
    where: { id: workerId },
  });
  if (!existing) {
    throw new ApiError(404, 'Worker not found');
  }

  // Establish session revocation cutoff BEFORE irreversible DB deletion so a Redis outage aborts safely before commit.
  await blacklist.revokeUserSessionsBefore(
    USER_ROLES.WORKER,
    workerId,
    Date.now(),
    { env: deps.env }
  );

  const impactedIssues = await db.$transaction(async (tx) => {
    const rooms = await tx.room.findMany({
      where: {
        worker_id: { has: workerId },
      },
    });

    for (const room of rooms) {
      const nextWorkerIds = (room.worker_id || []).filter((id) => id !== workerId);
      await tx.room.update({
        where: { id: room.id },
        data: { worker_id: nextWorkerIds },
      });
    }

    const openAssignedIssues = await tx.issue.findMany({
      where: {
        worker_id: workerId,
        status: 'REVIEW',
      },
      select: { id: true },
    });

    await tx.worker.delete({
      where: { id: workerId },
    });

    return openAssignedIssues;
  });

  // Refresh cutoff past DB commit; pre-commit revocation already blocked prior tokens.
  await blacklist
    .revokeUserSessionsBefore(USER_ROLES.WORKER, workerId, Date.now(), {
      env: deps.env,
    })
    .catch((err) => {
      logger.warn('Post-delete worker session cutoff refresh failed', {
        workerId,
        error: err?.message,
      });
    });

  for (const issue of impactedIssues) {
    await metadata.updateIssueMetadata(
      issue.id,
      { workflowState: WORKFLOW_STATES.ROUTED_TO_ADMIN },
      { env: deps.env }
    );
    await metadata.appendHistoryEvent(
      issue.id,
      {
        type: 'WORKER_REMOVED_ROUTED_TO_ADMIN',
        actorRole: USER_ROLES.ADMIN,
        actorId: SINGLETON_ADMIN_ID,
        message: 'Assigned worker was removed; complaint routed to Admin',
        details: { removedWorkerId: workerId },
      },
      { env: deps.env }
    );
  }

  await metadata.deleteWorkerWorkTypes(workerId, { env: deps.env });

  return { deletedWorkerId: workerId };
}

// ============================================================================
// ROOMS MANAGEMENT
// ============================================================================

export async function listAdminRooms(deps = {}) {
  const db = deps.prisma || prismaClient;

  const [rooms, workers] = await Promise.all([
    db.room.findMany({
      orderBy: [{ building_type: 'asc' }, { floor_no: 'asc' }, { room_no: 'asc' }],
    }),
    db.worker.findMany({
      select: WORKER_SAFE_SELECT,
    }),
  ]);

  const workerById = new Map(workers.map((w) => [w.id, w]));

  return rooms.map((room) => {
    const roomWorkers = (room.worker_id || [])
      .map((id) => workerById.get(id))
      .filter(Boolean);
    return formatRoom(room, roomWorkers);
  });
}

export async function createRoom(payload, deps = {}) {
  const db = deps.prisma || prismaClient;
  const validatedWorkerIds = await validateWorkerIds(
    db,
    payload.workerIds || []
  );

  const room = await db.room.create({
    data: {
      room_no: payload.roomNo ?? null,
      room_type: payload.roomType,
      floor_no: payload.floorNo,
      building_type: payload.buildingType ?? null,
      worker_id: validatedWorkerIds,
    },
  });

  const workers =
    validatedWorkerIds.length > 0
      ? await db.worker.findMany({
          where: { id: { in: validatedWorkerIds } },
          select: WORKER_SAFE_SELECT,
        })
      : [];

  return formatRoom(room, workers);
}

export async function updateRoom(roomId, payload, deps = {}) {
  const db = deps.prisma || prismaClient;

  const existing = await db.room.findUnique({
    where: { id: roomId },
  });
  if (!existing) {
    throw new ApiError(404, 'Room not found');
  }

  let nextWorkerIds;
  if (payload.workerIds !== undefined) {
    nextWorkerIds = await validateWorkerIds(db, payload.workerIds);
  }

  const updated = await db.room.update({
    where: { id: roomId },
    data: {
      ...(payload.roomNo !== undefined ? { room_no: payload.roomNo } : {}),
      ...(payload.roomType !== undefined ? { room_type: payload.roomType } : {}),
      ...(payload.floorNo !== undefined ? { floor_no: payload.floorNo } : {}),
      ...(payload.buildingType !== undefined
        ? { building_type: payload.buildingType }
        : {}),
      ...(nextWorkerIds !== undefined ? { worker_id: nextWorkerIds } : {}),
    },
  });

  const workerIds = updated.worker_id || [];
  const workers =
    workerIds.length > 0
      ? await db.worker.findMany({
          where: { id: { in: workerIds } },
          select: WORKER_SAFE_SELECT,
        })
      : [];

  return formatRoom(updated, workers);
}

export async function deleteRoom(roomId, deps = {}) {
  const db = deps.prisma || prismaClient;

  const existing = await db.room.findUnique({
    where: { id: roomId },
  });
  if (!existing) {
    throw new ApiError(404, 'Room not found');
  }

  const issueCount = await db.issue.count({
    where: { room_id: roomId },
  });
  if (issueCount > 0) {
    throw new ApiError(
      409,
      'Cannot delete room because existing complaints reference this room'
    );
  }

  await db.room.delete({
    where: { id: roomId },
  });

  return { deletedRoomId: roomId };
}

export async function setRoomWorkers(roomId, workerIds, deps = {}) {
  const db = deps.prisma || prismaClient;

  const existing = await db.room.findUnique({
    where: { id: roomId },
  });
  if (!existing) {
    throw new ApiError(404, 'Room not found');
  }

  const validatedWorkerIds = await validateWorkerIds(db, workerIds);

  const updated = await db.room.update({
    where: { id: roomId },
    data: { worker_id: validatedWorkerIds },
  });

  const workers =
    validatedWorkerIds.length > 0
      ? await db.worker.findMany({
          where: { id: { in: validatedWorkerIds } },
          select: WORKER_SAFE_SELECT,
        })
      : [];

  return formatRoom(updated, workers);
}

// ============================================================================
// ESCALATION CONFIGURATION
// ============================================================================

export async function getEscalationConfig(deps = {}) {
  const db = deps.prisma || prismaClient;
  const config = await db.escalation_config.findUnique({
    where: { singleton_key: 1 },
  });
  return formatEscalationConfig(config);
}

export async function upsertEscalationConfig(payload, deps = {}) {
  const db = deps.prisma || prismaClient;

  const config = await db.escalation_config.upsert({
    where: { singleton_key: 1 },
    update: {
      middle_level: payload.middleLevel,
      top_level: payload.topLevel,
      issue_duration: BigInt(payload.issueDuration),
    },
    create: {
      singleton_key: 1,
      middle_level: payload.middleLevel,
      top_level: payload.topLevel,
      issue_duration: BigInt(payload.issueDuration),
    },
  });

  return formatEscalationConfig(config);
}
