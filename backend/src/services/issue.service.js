import env from '../config/env.js';
import prismaClient from '../db/index.js';
import ApiError from '../utils/ApiError.js';
import {
  USER_ROLES,
  WORKFLOW_STATES,
} from '../utils/constants.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import {
  deriveDefaultWorkflowState,
  formatEscalationConfig,
  formatHistoryForRole,
  formatIssue,
  formatRoom,
  formatWorker,
  isIssueEscalatedForRole,
  STUDENT_SAFE_SELECT,
  STUDENT_WORKER_VIEW_SELECT,
  WORKER_PUBLIC_SELECT,
  WORKER_SAFE_SELECT,
} from '../models/projections.js';
import {
  appendHistoryEvent,
  getIssueHistory,
  getIssueMetadata,
  getManyIssueMetadata,
  updateIssueMetadata,
} from './issueMetadata.service.js';
import {
  cancelEscalationJobs,
  enqueueEmailJob,
  scheduleEscalationJobs,
} from '../queues/index.js';

const ISSUE_NEWEST_ORDER = Object.freeze([
  { created_at: 'desc' },
  { id: 'desc' },
]);

function getIssueDependencies(deps = {}) {
  return {
    db: deps.prisma || prismaClient,
    metadata: deps.metadataService || {
      appendHistoryEvent,
      getIssueHistory,
      getIssueMetadata,
      getManyIssueMetadata,
      updateIssueMetadata,
    },
    queues: deps.queueService || {
      enqueueEmailJob,
      scheduleEscalationJobs,
      cancelEscalationJobs,
    },
  };
}

function buildRoomLabel(room) {
  if (!room) return 'Unknown Room';
  const parts = [room.room_type];
  if (room.room_no !== null && room.room_no !== undefined) {
    parts.push(`#${room.room_no}`);
  }
  parts.push(`Floor ${room.floor_no}`);
  if (room.building_type) {
    parts.push(`(${room.building_type})`);
  }
  return parts.join(' ');
}

function validateComplaintImageInput(payload) {
  const safeKeyRegex = /^issues\/[a-zA-Z0-9-]+\.(jpg|jpeg|png|webp|gif)$/;

  if (payload.imageKey && !safeKeyRegex.test(payload.imageKey)) {
    throw new ApiError(400, 'Invalid complaint image key');
  }

  if (payload.imageUrl) {
    const appPrefix = `${env.APP_URL.replace(/\/+$/, '')}/api/v1/uploads/issues/`;
    const relativePrefix = '/api/v1/uploads/issues/';
    const allowedPrefixes = [appPrefix, relativePrefix];

    if (env.HAS_R2_CONFIG) {
      const r2Base = env.R2_PUBLIC_URL
        ? env.R2_PUBLIC_URL.replace(/\/+$/, '')
        : `${env.R2_ENDPOINT.replace(/\/+$/, '')}/${env.R2_BUCKET_NAME}`;
      allowedPrefixes.push(`${r2Base}/issues/`);
    }

    const matchesAllowedPrefix = allowedPrefixes.some((prefix) =>
      payload.imageUrl.startsWith(prefix)
    );
    if (!matchesAllowedPrefix) {
      throw new ApiError(400, 'Invalid complaint image URL');
    }
  }
}

async function enrichIssues(issues, metadataSvc, viewerRole = USER_ROLES.ADMIN) {
  const ids = issues.map((issue) => issue.id);
  const metaMap = await metadataSvc.getManyIssueMetadata(ids);
  return issues.map((issue) =>
    formatIssue(issue, metaMap.get(issue.id) || null, { viewerRole })
  );
}

function buildIssueTimer(durationSeconds, startedAtDate = new Date()) {
  const seconds = Number(durationSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }

  const startedMs = startedAtDate.getTime();
  return {
    durationSeconds: seconds,
    startedAt: new Date(startedMs).toISOString(),
    middleDeadlineAt: new Date(startedMs + seconds * 1000).toISOString(),
    topDeadlineAt: new Date(startedMs + seconds * 2 * 1000).toISOString(),
    stoppedAt: null,
  };
}

async function assertIssueNotEscalatedForActor(issue, metadataSvc, actorRole) {
  const currentMeta = await metadataSvc.getIssueMetadata(issue.id);
  if (isIssueEscalatedForRole(issue, currentMeta, actorRole)) {
    throw new ApiError(
      400,
      'Action is not allowed because this complaint has already been escalated'
    );
  }
  return currentMeta;
}

async function softDeleteIssueForActor(
  { issue, actorRole, actorId, deletedAtField },
  { db }
) {
  if (issue.status !== 'RESOLVED' && issue.status !== 'REJECTED') {
    throw new ApiError(
      400,
      `Only RESOLVED or REJECTED complaints can be deleted; current status is ${issue.status}`
    );
  }

  const formatDeletedTimestamp = (value) =>
    value instanceof Date ? value.toISOString() : value;

  if (issue[deletedAtField]) {
    return {
      issueId: issue.id,
      status: issue.status,
      hiddenForRole: actorRole,
      deletedAt: formatDeletedTimestamp(issue[deletedAtField]),
      alreadyDeleted: true,
    };
  }

  const deletedAt = new Date();
  const ownershipWhere =
    actorRole === USER_ROLES.STUDENT
      ? { student_id: actorId }
      : actorRole === USER_ROLES.WORKER
        ? { worker_id: actorId }
        : { room: { admin_id: actorId } };

  return db.$transaction(async (tx) => {
    const updateResult = await tx.issue.updateMany({
      where: {
        id: issue.id,
        status: { in: ['RESOLVED', 'REJECTED'] },
        [deletedAtField]: null,
        ...ownershipWhere,
      },
      data: {
        [deletedAtField]: deletedAt,
      },
    });

    if (updateResult.count === 0) {
      const latest = await tx.issue.findUnique({
        where: { id: issue.id },
        select: {
          id: true,
          status: true,
          [deletedAtField]: true,
        },
      });

      if (!latest) {
        throw new ApiError(404, 'Complaint not found');
      }
      if (latest[deletedAtField]) {
        return {
          issueId: latest.id,
          status: latest.status,
          hiddenForRole: actorRole,
          deletedAt: formatDeletedTimestamp(latest[deletedAtField]),
          alreadyDeleted: true,
        };
      }
      throw new ApiError(
        409,
        'Complaint status or ownership changed concurrently'
      );
    }

    return {
      issueId: issue.id,
      status: issue.status,
      hiddenForRole: actorRole,
      deletedAt: deletedAt.toISOString(),
      alreadyDeleted: false,
    };
  });
}

async function resolveIssueInternal(
  { issue, actorRole, actorId, resolutionNote },
  { db, metadata, queues }
) {
  if (issue.status !== 'REVIEW') {
    throw new ApiError(
      400,
      `Cannot resolve issue because current status is ${issue.status}`
    );
  }

  await assertIssueNotEscalatedForActor(issue, metadata, actorRole);

  const updated = await db.$transaction(async (tx) => {
    const where = {
      id: issue.id,
      status: 'REVIEW',
      ...(actorRole === USER_ROLES.WORKER ? { worker_id: actorId } : {}),
    };
    const result = await tx.issue.updateMany({
      where,
      data: { status: 'RESOLVED' },
    });
    if (result.count === 0) {
      throw new ApiError(
        409,
        'Complaint status or assignment changed concurrently'
      );
    }

    return tx.issue.findUnique({
      where: { id: issue.id },
      include: {
        room: true,
        worker: {
          select:
            actorRole === USER_ROLES.ADMIN
              ? WORKER_SAFE_SELECT
              : WORKER_PUBLIC_SELECT,
        },
        student: {
          select:
            actorRole === USER_ROLES.WORKER
              ? STUDENT_WORKER_VIEW_SELECT
              : STUDENT_SAFE_SELECT,
        },
      },
    });
  });

  await queues.cancelEscalationJobs(issue.id);

  const currentMeta = await metadata.getIssueMetadata(issue.id);
  const stoppedAt = new Date().toISOString();
  const nextMeta = await metadata.updateIssueMetadata(issue.id, {
    workflowState: WORKFLOW_STATES.RESOLVED,
    resolutionNote: resolutionNote || null,
    ...(currentMeta?.timer
      ? {
          timer: {
            ...currentMeta.timer,
            stoppedAt: currentMeta.timer.stoppedAt || stoppedAt,
          },
        }
      : {}),
  });

  await metadata.appendHistoryEvent(issue.id, {
    type: 'RESOLVED',
    actorRole,
    actorId,
    message: `Complaint marked as resolved by ${actorRole.toLowerCase()}`,
    details: {
      ...(resolutionNote ? { resolutionNote } : {}),
    },
  });

  return formatIssue(updated, nextMeta, { viewerRole: actorRole });
}

// ============================================================================
// STUDENT OPERATIONS
// ============================================================================

export async function listRooms(query = {}, deps = {}) {
  const { db } = getIssueDependencies(deps);
  const { page, limit, skip } = parsePagination(query);

  const where = {
    ...(query.adminId ? { admin_id: query.adminId } : {}),
    ...(query.roomType ? { room_type: query.roomType } : {}),
    ...(query.buildingType ? { building_type: query.buildingType } : {}),
    ...(query.floorNo !== undefined ? { floor_no: query.floorNo } : {}),
    ...(query.roomNo !== undefined ? { room_no: query.roomNo } : {}),
  };

  const [total, rooms] = await Promise.all([
    db.room.count({ where }),
    db.room.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ building_type: 'asc' }, { floor_no: 'asc' }, { room_no: 'asc' }],
    }),
  ]);

  return {
    items: rooms.map((room) =>
      formatRoom(room, undefined, { publicOnly: !query.adminId })
    ),
    pagination: buildPaginationMeta(total, page, limit),
  };
}

export async function getRoomWorkers(roomId, optionsOrDeps = {}, deps = {}) {
  const isDepsObj =
    optionsOrDeps &&
    ('prisma' in optionsOrDeps ||
      'metadataService' in optionsOrDeps ||
      'queueService' in optionsOrDeps);
  const effectiveDeps = isDepsObj ? optionsOrDeps : deps;
  const options = isDepsObj ? {} : optionsOrDeps || {};

  const { db } = getIssueDependencies(effectiveDeps);

  const room = await db.room.findUnique({
    where: { id: roomId },
  });
  if (!room) {
    throw new ApiError(404, 'Room not found');
  }
  if (options.adminId && room.admin_id !== options.adminId) {
    throw new ApiError(403, 'You are not authorized to access this room');
  }

  const workerIds = Array.isArray(room.worker_id) ? room.worker_id : [];
  const workers =
    workerIds.length > 0
      ? await db.worker.findMany({
          where: {
            id: { in: workerIds },
            admin_id: room.admin_id,
          },
          select: options.adminId ? WORKER_SAFE_SELECT : WORKER_PUBLIC_SELECT,
          orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }],
        })
      : [];

  return {
    room: formatRoom(room, undefined, { publicOnly: !options.adminId }),
    workers: workers.map((w) =>
      formatWorker(w, { publicOnly: !options.adminId })
    ),
    hasAvailableWorkers: workers.length > 0,
  };
}

export async function createStudentIssue(studentId, payload, deps = {}) {
  const { db, metadata, queues } = getIssueDependencies(deps);

  validateComplaintImageInput(payload);

  const room = await db.room.findUnique({
    where: { id: payload.roomId },
    include: {
      admin: {
        include: {
          escalation_config: true,
        },
      },
    },
  });

  if (!room) {
    throw new ApiError(404, 'Selected room not found');
  }

  const roomWorkerIds = Array.isArray(room.worker_id) ? room.worker_id : [];
  const availableWorkers =
    roomWorkerIds.length > 0
      ? await db.worker.findMany({
          where: {
            id: { in: roomWorkerIds },
            admin_id: room.admin_id,
          },
          select: WORKER_SAFE_SELECT,
        })
      : [];

  let selectedWorker = null;

  if (availableWorkers.length > 0) {
    if (!payload.workerId) {
      throw new ApiError(
        400,
        'workerId is required because workers are available for the selected room'
      );
    }
    selectedWorker = availableWorkers.find((w) => w.id === payload.workerId);
    if (!selectedWorker) {
      throw new ApiError(
        400,
        'Selected worker is not assigned to the selected room'
      );
    }
  } else if (payload.workerId) {
    throw new ApiError(
      400,
      'No workers are available for the selected room; omit workerId to route directly to Admin'
    );
  }

  const student = await db.student.findUnique({
    where: { id: studentId },
    select: STUDENT_SAFE_SELECT,
  });
  if (!student) {
    throw new ApiError(401, 'Student account not found');
  }

  const createdIssue = await db.$transaction(async (tx) => {
    return tx.issue.create({
      data: {
        room_id: room.id,
        worker_id: selectedWorker ? selectedWorker.id : null,
        student_id: studentId,
        title: payload.title,
        desc: payload.description ?? null,
        status: 'REVIEW',
      },
      include: {
        room: true,
        worker: { select: WORKER_PUBLIC_SELECT },
        student: { select: STUDENT_SAFE_SELECT },
      },
    });
  });

  const imageMeta =
    payload.imageUrl || payload.imageKey
      ? {
          url: payload.imageUrl || null,
          objectKey: payload.imageKey || null,
        }
      : null;

  const initialWorkflowState = selectedWorker
    ? WORKFLOW_STATES.ASSIGNED_TO_WORKER
    : WORKFLOW_STATES.ROUTED_TO_ADMIN;

  const escalationDuration = room.admin?.escalation_config?.issue_duration
    ? Number(room.admin.escalation_config.issue_duration)
    : null;
  const timerMeta = buildIssueTimer(escalationDuration);

  await metadata.updateIssueMetadata(createdIssue.id, {
    workflowState: initialWorkflowState,
    image: imageMeta,
    timer: timerMeta,
  });

  await metadata.appendHistoryEvent(createdIssue.id, {
    type: 'CREATED',
    actorRole: USER_ROLES.STUDENT,
    actorId: studentId,
    message: selectedWorker
      ? `Complaint submitted and assigned to worker ${selectedWorker.first_name} ${selectedWorker.last_name}`
      : 'Complaint submitted with no available worker; routed directly to Admin',
    details: {
      roomId: room.id,
      workerId: selectedWorker?.id ?? null,
      routedTo: selectedWorker ? 'WORKER' : 'ADMIN',
      hasImage: Boolean(imageMeta),
    },
  });

  const roomLabel = buildRoomLabel(room);
  const studentName = `${student.first_name} ${student.last_name}`.trim();

  if (selectedWorker) {
    await queues.enqueueEmailJob('WORKER_ASSIGNED', {
      issueId: createdIssue.id,
      title: createdIssue.title,
      description: createdIssue.desc,
      roomLabel,
      studentName,
      workerId: selectedWorker.id,
      workerEmail: selectedWorker.email,
      workerName: `${selectedWorker.first_name} ${selectedWorker.last_name}`.trim(),
      durationSeconds: timerMeta?.durationSeconds ?? null,
    });
  } else {
    await queues.enqueueEmailJob('NO_WORKER_AVAILABLE_ADMIN', {
      issueId: createdIssue.id,
      adminId: room.admin_id,
      recipientEmail: room.admin?.escalation_config?.middle_level || null,
      title: createdIssue.title,
      description: createdIssue.desc,
      roomLabel,
      studentName,
      durationSeconds: timerMeta?.durationSeconds ?? null,
    });
  }

  let escalationSchedule = { scheduled: false, reason: 'NOT_CONFIGURED' };
  if (escalationDuration && escalationDuration > 0) {
    escalationSchedule = await queues.scheduleEscalationJobs(
      createdIssue.id,
      room.admin_id,
      escalationDuration
    );
  }

  const meta = await metadata.getIssueMetadata(createdIssue.id);
  const formatted = formatIssue(createdIssue, meta, {
    viewerRole: USER_ROLES.STUDENT,
  });

  return {
    issueId: createdIssue.id,
    status: createdIssue.status,
    ...formatted,
    escalationSchedule,
  };
}

export async function getStudentDashboard(studentId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);

  const baseWhere = { student_id: studentId, student_deleted_at: null };

  const [
    totalSubmitted,
    underReview,
    resolved,
    rejected,
    openReviewIssues,
    recentClosedIssues,
  ] = await Promise.all([
    db.issue.count({ where: baseWhere }),
    db.issue.count({ where: { ...baseWhere, status: 'REVIEW' } }),
    db.issue.count({ where: { ...baseWhere, status: 'RESOLVED' } }),
    db.issue.count({ where: { ...baseWhere, status: 'REJECTED' } }),
    db.issue.findMany({
      where: { ...baseWhere, status: 'REVIEW' },
      orderBy: ISSUE_NEWEST_ORDER,
      include: {
        room: true,
        worker: { select: WORKER_PUBLIC_SELECT },
      },
    }),
    db.issue.findMany({
      where: {
        ...baseWhere,
        status: { in: ['RESOLVED', 'REJECTED'] },
      },
      orderBy: ISSUE_NEWEST_ORDER,
      take: 100,
      include: {
        room: true,
        worker: { select: WORKER_PUBLIC_SELECT },
      },
    }),
  ]);

  const combinedIssues = [...openReviewIssues, ...recentClosedIssues];
  const metaMap = await metadata.getManyIssueMetadata(
    combinedIssues.map((issue) => issue.id)
  );

  let assignedToWorker = 0;
  let routedToAdmin = 0;

  for (const issue of openReviewIssues) {
    const meta = metaMap.get(issue.id) || null;
    const effectiveState =
      meta?.workflowState || deriveDefaultWorkflowState(issue);

    // Only active REVIEW complaints without an assigned worker count as routedToAdmin;
    // historical RESOLVED/REJECTED rows with worker_id=null are never treated as routed to Admin.
    if (issue.worker_id) {
      assignedToWorker += 1;
    } else if (effectiveState === WORKFLOW_STATES.ROUTED_TO_ADMIN) {
      routedToAdmin += 1;
    }
  }

  const formattedCombined = combinedIssues.map((issue, idx) => {
    const meta = metaMap.get(issue.id) || null;
    const createdMs = issue.created_at
      ? new Date(issue.created_at).getTime()
      : NaN;
    const updatedMs = meta?.updatedAt ? Date.parse(meta.updatedAt) : NaN;
    const sortMs = Number.isFinite(updatedMs)
      ? updatedMs
      : Number.isFinite(createdMs)
        ? createdMs
        : -1;
    return {
      formatted: formatIssue(issue, meta, { viewerRole: USER_ROLES.STUDENT }),
      sortMs,
      createdMs: Number.isFinite(createdMs) ? createdMs : -1,
      fallbackOrder: idx,
      isOpen: issue.status === 'REVIEW',
    };
  });

  formattedCombined.sort((a, b) => {
    if (a.sortMs !== b.sortMs) {
      return b.sortMs - a.sortMs;
    }
    if (a.createdMs !== b.createdMs) {
      return b.createdMs - a.createdMs;
    }
    if (a.isOpen !== b.isOpen) {
      return a.isOpen ? -1 : 1;
    }
    if (a.formatted.id !== b.formatted.id) {
      return b.formatted.id.localeCompare(a.formatted.id);
    }
    return a.fallbackOrder - b.fallbackOrder;
  });

  const recentComplaints = formattedCombined
    .slice(0, 5)
    .map((entry) => entry.formatted);

  return {
    stats: {
      totalSubmitted,
      underReview,
      assignedToWorker,
      routedToAdmin,
      resolved,
      rejected,
    },
    recentComplaints,
  };
}

export async function listStudentIssues(studentId, query = {}, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const { page, limit, skip } = parsePagination(query);

  const where = {
    student_id: studentId,
    student_deleted_at: null,
    ...(query.status ? { status: query.status } : {}),
  };

  const [total, issues] = await Promise.all([
    db.issue.count({ where }),
    db.issue.findMany({
      where,
      skip,
      take: limit,
      orderBy: ISSUE_NEWEST_ORDER,
      include: {
        room: true,
        worker: { select: WORKER_PUBLIC_SELECT },
      },
    }),
  ]);

  return {
    items: await enrichIssues(issues, metadata, USER_ROLES.STUDENT),
    pagination: buildPaginationMeta(total, page, limit),
  };
}

export async function getStudentIssueById(studentId, issueId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);

  const issue = await db.issue.findUnique({
    where: { id: issueId },
    include: {
      room: true,
      worker: { select: WORKER_PUBLIC_SELECT },
      student: { select: STUDENT_SAFE_SELECT },
    },
  });

  if (!issue) {
    throw new ApiError(404, 'Complaint not found');
  }
  if (issue.student_id !== studentId) {
    throw new ApiError(403, 'You can only access your own complaints');
  }
  if (issue.student_deleted_at) {
    throw new ApiError(404, 'Complaint not found');
  }

  const [meta, history] = await Promise.all([
    metadata.getIssueMetadata(issueId),
    metadata.getIssueHistory(issueId),
  ]);

  const rawHistory = history.length > 0 ? history : buildFallbackHistory(issue);

  return {
    ...formatIssue(issue, meta, { viewerRole: USER_ROLES.STUDENT }),
    history: formatHistoryForRole(rawHistory, USER_ROLES.STUDENT),
  };
}

export async function getStudentIssueHistory(studentId, issueId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);

  const issue = await db.issue.findUnique({
    where: { id: issueId },
    select: {
      id: true,
      student_id: true,
      worker_id: true,
      room_id: true,
      status: true,
      student_deleted_at: true,
    },
  });

  if (!issue) {
    throw new ApiError(404, 'Complaint not found');
  }
  if (issue.student_id !== studentId) {
    throw new ApiError(403, 'You can only view history for your own complaints');
  }
  if (issue.student_deleted_at) {
    throw new ApiError(404, 'Complaint not found');
  }

  const history = await metadata.getIssueHistory(issueId);
  const rawHistory = history.length > 0 ? history : buildFallbackHistory(issue);
  return {
    issueId,
    status: issue.status,
    history: formatHistoryForRole(rawHistory, USER_ROLES.STUDENT),
  };
}

export async function deleteStudentIssue(studentId, issueId, deps = {}) {
  const { db } = getIssueDependencies(deps);

  const issue = await db.issue.findUnique({
    where: { id: issueId },
  });

  if (!issue) {
    throw new ApiError(404, 'Complaint not found');
  }
  if (issue.student_id !== studentId) {
    throw new ApiError(403, 'You can only delete your own complaints');
  }

  return softDeleteIssueForActor(
    {
      issue,
      actorRole: USER_ROLES.STUDENT,
      actorId: studentId,
      deletedAtField: 'student_deleted_at',
    },
    { db }
  );
}

function buildFallbackHistory(issue) {
  return [
    {
      id: `fallback-${issue.id}`,
      issueId: issue.id,
      type: 'CREATED',
      actorRole: USER_ROLES.STUDENT,
      actorId: issue.student_id,
      message: issue.worker_id
        ? 'Complaint created and assigned to a worker'
        : 'Complaint created and routed to Admin',
      details: {
        status: issue.status,
        workerId: issue.worker_id ?? null,
        roomId: issue.room_id,
        reconstructedFromDatabase: true,
      },
      createdAt: null,
    },
  ];
}

// ============================================================================
// WORKER OPERATIONS
// ============================================================================

export async function getWorkerDashboard(workerId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);

  const worker = await db.worker.findUnique({
    where: { id: workerId },
    select: {
      id: true,
      admin_id: true,
    },
  });
  if (!worker) {
    throw new ApiError(401, 'Worker account not found');
  }

  const baseWhere = { worker_id: workerId, worker_deleted_at: null };

  const [
    totalAssigned,
    open,
    resolved,
    rejected,
    openAssignedIssues,
    assignedRoomRows,
    escalationConfig,
  ] = await Promise.all([
    db.issue.count({ where: baseWhere }),
    db.issue.count({ where: { ...baseWhere, status: 'REVIEW' } }),
    db.issue.count({ where: { ...baseWhere, status: 'RESOLVED' } }),
    db.issue.count({ where: { ...baseWhere, status: 'REJECTED' } }),
    db.issue.findMany({
      where: { ...baseWhere, status: 'REVIEW' },
      orderBy: ISSUE_NEWEST_ORDER,
      include: {
        room: true,
        student: { select: STUDENT_WORKER_VIEW_SELECT },
      },
    }),
    db.room.findMany({
      where: {
        admin_id: worker.admin_id,
        worker_id: { has: workerId },
      },
      orderBy: [{ building_type: 'asc' }, { floor_no: 'asc' }, { room_no: 'asc' }],
    }),
    db.escalation_config.findUnique({
      where: { admin_id: worker.admin_id },
    }),
  ]);

  const metaMap = await metadata.getManyIssueMetadata(
    openAssignedIssues.map((issue) => issue.id)
  );

  let withinDeadline = 0;
  let overdue = 0;
  let escalatedOpen = 0;
  let withoutDeadline = 0;

  const urgentCandidates = openAssignedIssues.map((issue, idx) => {
    const meta = metaMap.get(issue.id) || null;
    const formatted = formatIssue(issue, meta, { viewerRole: USER_ROLES.WORKER });
    const timer = formatted.timer;

    const rawEscalation = meta?.escalation || {};
    const isFormallyEscalated = Boolean(
      rawEscalation.middleSent || rawEscalation.topSent
    );
    if (isFormallyEscalated) {
      escalatedOpen += 1;
    }

    const nowMs = timer?.serverTime ? Date.parse(timer.serverTime) : Date.now();
    const middleMs = timer?.middleDeadlineAt
      ? Date.parse(timer.middleDeadlineAt)
      : NaN;
    const isDeadlineElapsed = Boolean(
      timer && Number.isFinite(middleMs) && nowMs >= middleMs
    );

    if (!timer) {
      withoutDeadline += 1;
    } else if (isDeadlineElapsed || timer.escalated) {
      // Distinguish past-due deadline state vs formal escalation completed by background worker.
      overdue += 1;
    } else {
      withinDeadline += 1;
    }

    const createdMs = issue.created_at
      ? new Date(issue.created_at).getTime()
      : NaN;

    return {
      formatted,
      hasTimer: Boolean(timer),
      isOverdue: Boolean(timer && (isDeadlineElapsed || timer.escalated)),
      middleMs: Number.isFinite(middleMs) ? middleMs : Number.POSITIVE_INFINITY,
      createdMs: Number.isFinite(createdMs) ? createdMs : -1,
      fallbackOrder: idx,
    };
  });

  urgentCandidates.sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) {
      return a.isOverdue ? -1 : 1;
    }
    if (a.hasTimer !== b.hasTimer) {
      return a.hasTimer ? -1 : 1;
    }
    if (a.middleMs !== b.middleMs) {
      return a.middleMs - b.middleMs;
    }
    if (a.createdMs !== b.createdMs) {
      return b.createdMs - a.createdMs;
    }
    return a.fallbackOrder - b.fallbackOrder;
  });

  const urgentComplaints = urgentCandidates
    .slice(0, 5)
    .map((entry) => entry.formatted);
  const urgentIds = new Set(urgentComplaints.map((item) => item.id));
  const recentAssignedComplaints = openAssignedIssues
    .filter((issue) => !urgentIds.has(issue.id))
    .slice(0, 5)
    .map((issue) =>
      formatIssue(issue, metaMap.get(issue.id) || null, {
        viewerRole: USER_ROLES.WORKER,
      })
    );

  const assignedRooms = assignedRoomRows.map((room) =>
    formatRoom(room, undefined, { publicOnly: true })
  );

  const rawDuration = escalationConfig?.issue_duration;
  const responseWindowSeconds =
    rawDuration !== null && rawDuration !== undefined && Number(rawDuration) > 0
      ? Number(rawDuration)
      : null;

  return {
    stats: {
      totalAssigned,
      open,
      withinDeadline,
      overdue,
      escalatedOpen,
      withoutDeadline,
      resolved,
      rejected,
      assignedRooms: assignedRooms.length,
    },
    responseWindowSeconds,
    assignedRooms,
    urgentComplaints,
    recentAssignedComplaints,
  };
}

export async function listWorkerIssues(workerId, query = {}, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const { page, limit, skip } = parsePagination(query);

  const where = {
    worker_id: workerId,
    worker_deleted_at: null,
    ...(query.status ? { status: query.status } : {}),
  };

  const [total, issues] = await Promise.all([
    db.issue.count({ where }),
    db.issue.findMany({
      where,
      skip,
      take: limit,
      orderBy: ISSUE_NEWEST_ORDER,
      include: {
        room: true,
        student: { select: STUDENT_WORKER_VIEW_SELECT },
      },
    }),
  ]);

  return {
    items: await enrichIssues(issues, metadata, USER_ROLES.WORKER),
    pagination: buildPaginationMeta(total, page, limit),
  };
}

async function getWorkerOwnedIssue(
  db,
  workerId,
  issueId,
  { includeDeleted = false } = {}
) {
  const issue = await db.issue.findUnique({
    where: { id: issueId },
    include: {
      room: true,
      worker: { select: WORKER_SAFE_SELECT },
      student: { select: STUDENT_WORKER_VIEW_SELECT },
    },
  });

  if (!issue) {
    throw new ApiError(404, 'Complaint not found');
  }
  if (issue.worker_id !== workerId) {
    throw new ApiError(403, 'This complaint is not assigned to you');
  }
  if (!includeDeleted && issue.worker_deleted_at) {
    throw new ApiError(404, 'Complaint not found');
  }
  return issue;
}

export async function getWorkerIssueById(workerId, issueId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const issue = await getWorkerOwnedIssue(db, workerId, issueId);

  const [meta, history] = await Promise.all([
    metadata.getIssueMetadata(issueId),
    metadata.getIssueHistory(issueId),
  ]);

  const rawHistory = history.length > 0 ? history : buildFallbackHistory(issue);

  return {
    ...formatIssue(issue, meta, { viewerRole: USER_ROLES.WORKER }),
    history: formatHistoryForRole(rawHistory, USER_ROLES.WORKER),
  };
}

export async function acceptWorkerIssue(workerId, issueId, payload = {}, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const issue = await getWorkerOwnedIssue(db, workerId, issueId);

  if (issue.status !== 'REVIEW') {
    throw new ApiError(
      400,
      `Cannot accept complaint because current status is ${issue.status}`
    );
  }

  await assertIssueNotEscalatedForActor(issue, metadata, USER_ROLES.WORKER);

  const nextMeta = await metadata.updateIssueMetadata(issue.id, {
    workflowState: WORKFLOW_STATES.ACCEPTED,
    ...(payload.note ? { progressNote: payload.note } : {}),
  });

  await metadata.appendHistoryEvent(issue.id, {
    type: 'ACCEPTED',
    actorRole: USER_ROLES.WORKER,
    actorId: workerId,
    message: 'Worker accepted the assigned complaint',
    details: {
      ...(payload.note ? { note: payload.note } : {}),
    },
  });

  return formatIssue(issue, nextMeta, { viewerRole: USER_ROLES.WORKER });
}

export async function rejectWorkerIssue(workerId, issueId, payload, deps = {}) {
  const { db, metadata, queues } = getIssueDependencies(deps);
  const issue = await getWorkerOwnedIssue(db, workerId, issueId);

  if (issue.status !== 'REVIEW') {
    throw new ApiError(
      400,
      `Cannot reject complaint because current status is ${issue.status}`
    );
  }

  await assertIssueNotEscalatedForActor(issue, metadata, USER_ROLES.WORKER);

  const workerName = issue.worker
    ? `${issue.worker.first_name} ${issue.worker.last_name}`.trim()
    : 'Assigned Worker';
  const workerEmail = issue.worker?.email || '';

  // Atomically verify status=REVIEW & worker_id match while clearing worker_id.
  const updated = await db.$transaction(async (tx) => {
    const result = await tx.issue.updateMany({
      where: {
        id: issue.id,
        status: 'REVIEW',
        worker_id: workerId,
      },
      data: {
        worker_id: null,
        status: 'REVIEW',
      },
    });
    if (result.count === 0) {
      throw new ApiError(
        409,
        'Complaint status or assignment changed concurrently'
      );
    }

    return tx.issue.findUnique({
      where: { id: issue.id },
      include: {
        room: true,
        worker: { select: WORKER_SAFE_SELECT },
        student: { select: STUDENT_WORKER_VIEW_SELECT },
      },
    });
  });

  const nextMeta = await metadata.updateIssueMetadata(issue.id, {
    workflowState: WORKFLOW_STATES.ROUTED_TO_ADMIN,
    rejectionReason: payload.reason,
    rejectedByWorkerId: workerId,
  });

  await metadata.appendHistoryEvent(issue.id, {
    type: 'WORKER_REJECTED',
    actorRole: USER_ROLES.WORKER,
    actorId: workerId,
    message: `Worker ${workerName} rejected assignment and routed complaint to Admin`,
    details: {
      workerId,
      workerName,
      reason: payload.reason,
    },
  });

  const escalationConfig = await db.escalation_config.findUnique({
    where: { admin_id: updated.room.admin_id },
  });

  await queues.enqueueEmailJob('WORKER_REJECTED_ADMIN', {
    issueId: updated.id,
    adminId: updated.room.admin_id,
    recipientEmail: escalationConfig?.middle_level || null,
    title: updated.title,
    description: updated.desc,
    roomLabel: buildRoomLabel(updated.room),
    workerName,
    workerEmail,
    reason: payload.reason,
    durationSeconds: nextMeta?.timer?.durationSeconds ?? null,
  });

  return formatIssue(updated, nextMeta, { viewerRole: USER_ROLES.WORKER });
}

export async function updateWorkerIssueStatus(
  workerId,
  issueId,
  payload,
  deps = {}
) {
  const { db, metadata, queues } = getIssueDependencies(deps);
  const issue = await getWorkerOwnedIssue(db, workerId, issueId);

  if (payload.status === 'RESOLVED') {
    return resolveIssueInternal(
      {
        issue,
        actorRole: USER_ROLES.WORKER,
        actorId: workerId,
        resolutionNote: payload.note,
      },
      { db, metadata, queues }
    );
  }

  if (issue.status !== 'REVIEW') {
    throw new ApiError(
      400,
      `Cannot update progress because current status is ${issue.status}`
    );
  }

  await assertIssueNotEscalatedForActor(issue, metadata, USER_ROLES.WORKER);

  const nextMeta = await metadata.updateIssueMetadata(issue.id, {
    workflowState: payload.status,
    ...(payload.note ? { progressNote: payload.note } : {}),
  });

  await metadata.appendHistoryEvent(issue.id, {
    type: 'PROGRESS_UPDATED',
    actorRole: USER_ROLES.WORKER,
    actorId: workerId,
    message: `Worker updated complaint workflow state to ${payload.status}`,
    details: {
      workflowState: payload.status,
      ...(payload.note ? { note: payload.note } : {}),
    },
  });

  return formatIssue(issue, nextMeta, { viewerRole: USER_ROLES.WORKER });
}

export async function resolveWorkerIssue(workerId, issueId, payload = {}, deps = {}) {
  const { db, metadata, queues } = getIssueDependencies(deps);
  const issue = await getWorkerOwnedIssue(db, workerId, issueId);

  return resolveIssueInternal(
    {
      issue,
      actorRole: USER_ROLES.WORKER,
      actorId: workerId,
      resolutionNote: payload.resolutionNote,
    },
    { db, metadata, queues }
  );
}

export async function deleteWorkerIssue(workerId, issueId, deps = {}) {
  const { db } = getIssueDependencies(deps);
  const issue = await getWorkerOwnedIssue(db, workerId, issueId, {
    includeDeleted: true,
  });

  return softDeleteIssueForActor(
    {
      issue,
      actorRole: USER_ROLES.WORKER,
      actorId: workerId,
      deletedAtField: 'worker_deleted_at',
    },
    { db }
  );
}

// ============================================================================
// ADMIN COMPLAINT & DASHBOARD OPERATIONS
// ============================================================================

export async function getAdminDashboard(adminId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);

  const issueScope = { room: { admin_id: adminId }, admin_deleted_at: null };

  const [
    totalIssues,
    openIssuesCount,
    resolvedIssuesCount,
    rejectedIssuesCount,
    unassignedOpenCount,
    totalWorkers,
    totalRooms,
    escalationConfig,
    openIssues,
  ] = await Promise.all([
    db.issue.count({ where: issueScope }),
    db.issue.count({ where: { ...issueScope, status: 'REVIEW' } }),
    db.issue.count({ where: { ...issueScope, status: 'RESOLVED' } }),
    db.issue.count({ where: { ...issueScope, status: 'REJECTED' } }),
    db.issue.count({
      where: { ...issueScope, status: 'REVIEW', worker_id: null },
    }),
    db.worker.count({ where: { admin_id: adminId } }),
    db.room.count({ where: { admin_id: adminId } }),
    db.escalation_config.findUnique({ where: { admin_id: adminId } }),
    db.issue.findMany({
      where: { ...issueScope, status: 'REVIEW' },
      orderBy: ISSUE_NEWEST_ORDER,
      include: {
        room: true,
        worker: { select: WORKER_SAFE_SELECT },
        student: { select: STUDENT_SAFE_SELECT },
      },
    }),
  ]);

  const enrichedOpen = await enrichIssues(openIssues, metadata);
  const escalatedOpenIssues = enrichedOpen.filter(
    (item) => item.escalation.middleSent || item.escalation.topSent
  );
  const escalatedIds = new Set(escalatedOpenIssues.map((item) => item.id));
  const recentOpenIssues = enrichedOpen
    .filter((item) => !escalatedIds.has(item.id))
    .slice(0, 5);

  return {
    stats: {
      totalIssues,
      openIssues: openIssuesCount,
      resolvedIssues: resolvedIssuesCount,
      rejectedIssues: rejectedIssuesCount,
      routedToAdminOpen: unassignedOpenCount,
      escalatedOpen: escalatedOpenIssues.length,
      totalWorkers,
      totalRooms,
    },
    escalationConfig: formatEscalationConfig(escalationConfig),
    escalatedIssues: escalatedOpenIssues,
    recentOpenIssues,
  };
}

export async function listAdminIssues(adminId, query = {}, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const { page, limit, skip } = parsePagination(query);

  const where = {
    room: { admin_id: adminId },
    admin_deleted_at: null,
    ...(query.status ? { status: query.status } : {}),
    ...(query.unassignedOnly ? { worker_id: null } : {}),
    ...(query.roomId ? { room_id: query.roomId } : {}),
    ...(query.workerId ? { worker_id: query.workerId } : {}),
  };

  if (query.escalatedOnly) {
    const allMatching = await db.issue.findMany({
      where,
      orderBy: ISSUE_NEWEST_ORDER,
      include: {
        room: true,
        worker: { select: WORKER_SAFE_SELECT },
        student: { select: STUDENT_SAFE_SELECT },
      },
    });
    const enriched = await enrichIssues(allMatching, metadata);
    const escalated = enriched.filter(
      (item) => item.escalation.middleSent || item.escalation.topSent
    );
    return {
      items: escalated.slice(skip, skip + limit),
      pagination: buildPaginationMeta(escalated.length, page, limit),
    };
  }

  const [total, issues] = await Promise.all([
    db.issue.count({ where }),
    db.issue.findMany({
      where,
      skip,
      take: limit,
      orderBy: ISSUE_NEWEST_ORDER,
      include: {
        room: true,
        worker: { select: WORKER_SAFE_SELECT },
        student: { select: STUDENT_SAFE_SELECT },
      },
    }),
  ]);

  return {
    items: await enrichIssues(issues, metadata),
    pagination: buildPaginationMeta(total, page, limit),
  };
}

async function getAdminOwnedIssue(
  db,
  adminId,
  issueId,
  { includeDeleted = false } = {}
) {
  const issue = await db.issue.findUnique({
    where: { id: issueId },
    include: {
      room: true,
      worker: { select: WORKER_SAFE_SELECT },
      student: { select: STUDENT_SAFE_SELECT },
    },
  });

  if (!issue) {
    throw new ApiError(404, 'Complaint not found');
  }
  if (issue.room?.admin_id !== adminId) {
    throw new ApiError(403, 'You are not authorized to access this complaint');
  }
  if (!includeDeleted && issue.admin_deleted_at) {
    throw new ApiError(404, 'Complaint not found');
  }
  return issue;
}

export async function getAdminIssueById(adminId, issueId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const issue = await getAdminOwnedIssue(db, adminId, issueId);

  const [meta, history] = await Promise.all([
    metadata.getIssueMetadata(issueId),
    metadata.getIssueHistory(issueId),
  ]);

  return {
    ...formatIssue(issue, meta),
    history: history.length > 0 ? history : buildFallbackHistory(issue),
  };
}

export async function resolveAdminIssue(adminId, issueId, payload = {}, deps = {}) {
  const { db, metadata, queues } = getIssueDependencies(deps);
  const issue = await getAdminOwnedIssue(db, adminId, issueId);

  return resolveIssueInternal(
    {
      issue,
      actorRole: USER_ROLES.ADMIN,
      actorId: adminId,
      resolutionNote: payload.resolutionNote,
    },
    { db, metadata, queues }
  );
}

export async function rejectAdminIssue(adminId, issueId, payload, deps = {}) {
  const { db, metadata, queues } = getIssueDependencies(deps);
  const issue = await getAdminOwnedIssue(db, adminId, issueId);

  if (issue.status !== 'REVIEW') {
    throw new ApiError(
      400,
      `Cannot reject complaint because current status is ${issue.status}`
    );
  }

  const updated = await db.$transaction(async (tx) => {
    const result = await tx.issue.updateMany({
      where: {
        id: issue.id,
        status: 'REVIEW',
      },
      data: { status: 'REJECTED' },
    });
    if (result.count === 0) {
      throw new ApiError(409, 'Complaint status changed concurrently');
    }

    return tx.issue.findUnique({
      where: { id: issue.id },
      include: {
        room: true,
        worker: { select: WORKER_SAFE_SELECT },
        student: { select: STUDENT_SAFE_SELECT },
      },
    });
  });

  await queues.cancelEscalationJobs(issue.id);

  const currentMeta = await metadata.getIssueMetadata(issue.id);
  const stoppedAt = new Date().toISOString();
  const nextMeta = await metadata.updateIssueMetadata(issue.id, {
    workflowState: WORKFLOW_STATES.REJECTED,
    adminRejectionReason: payload.reason,
    ...(currentMeta?.timer
      ? {
          timer: {
            ...currentMeta.timer,
            stoppedAt: currentMeta.timer.stoppedAt || stoppedAt,
          },
        }
      : {}),
  });

  await metadata.appendHistoryEvent(issue.id, {
    type: 'ADMIN_REJECTED',
    actorRole: USER_ROLES.ADMIN,
    actorId: adminId,
    message: 'Admin closed/rejected complaint',
    details: {
      reason: payload.reason,
    },
  });

  return formatIssue(updated, nextMeta, { viewerRole: USER_ROLES.ADMIN });
}

export async function deleteAdminIssue(adminId, issueId, deps = {}) {
  const { db } = getIssueDependencies(deps);
  const issue = await getAdminOwnedIssue(db, adminId, issueId, {
    includeDeleted: true,
  });

  return softDeleteIssueForActor(
    {
      issue,
      actorRole: USER_ROLES.ADMIN,
      actorId: adminId,
      deletedAtField: 'admin_deleted_at',
    },
    { db }
  );
}
