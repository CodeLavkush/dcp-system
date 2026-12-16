import prismaClient from '../db/index.js';
import ApiError from '../utils/ApiError.js';
import {
  USER_ROLES,
  WORKFLOW_STATES,
} from '../utils/constants.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import {
  formatEscalationConfig,
  formatIssue,
  formatRoom,
  formatWorker,
  STUDENT_SAFE_SELECT,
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

async function enrichIssues(issues, metadataSvc) {
  const ids = issues.map((issue) => issue.id);
  const metaMap = await metadataSvc.getManyIssueMetadata(ids);
  return issues.map((issue) => formatIssue(issue, metaMap.get(issue.id) || null));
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

  const updated = await db.issue.update({
    where: { id: issue.id },
    data: { status: 'RESOLVED' },
    include: {
      room: true,
      worker: { select: WORKER_SAFE_SELECT },
      student: { select: STUDENT_SAFE_SELECT },
    },
  });

  await queues.cancelEscalationJobs(issue.id);

  const nextMeta = await metadata.updateIssueMetadata(issue.id, {
    workflowState: WORKFLOW_STATES.RESOLVED,
    resolutionNote: resolutionNote || null,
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

  return formatIssue(updated, nextMeta);
}

// ============================================================================
// STUDENT OPERATIONS
// ============================================================================

export async function listRooms(query = {}, deps = {}) {
  const { db } = getIssueDependencies(deps);
  const { page, limit, skip } = parsePagination(query);

  const where = {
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
    items: rooms.map((room) => formatRoom(room)),
    pagination: buildPaginationMeta(total, page, limit),
  };
}

export async function getRoomWorkers(roomId, deps = {}) {
  const { db } = getIssueDependencies(deps);

  const room = await db.room.findUnique({
    where: { id: roomId },
  });
  if (!room) {
    throw new ApiError(404, 'Room not found');
  }

  const workerIds = Array.isArray(room.worker_id) ? room.worker_id : [];
  const workers =
    workerIds.length > 0
      ? await db.worker.findMany({
          where: {
            id: { in: workerIds },
            admin_id: room.admin_id,
          },
          select: WORKER_SAFE_SELECT,
          orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }],
        })
      : [];

  return {
    room: formatRoom(room),
    workers: workers.map((w) => formatWorker(w)),
    hasAvailableWorkers: workers.length > 0,
  };
}

export async function createStudentIssue(studentId, payload, deps = {}) {
  const { db, metadata, queues } = getIssueDependencies(deps);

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
        worker: { select: WORKER_SAFE_SELECT },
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

  await metadata.updateIssueMetadata(createdIssue.id, {
    workflowState: initialWorkflowState,
    image: imageMeta,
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
    });
  } else {
    await queues.enqueueEmailJob('NO_WORKER_AVAILABLE_ADMIN', {
      issueId: createdIssue.id,
      adminId: room.admin_id,
      title: createdIssue.title,
      description: createdIssue.desc,
      roomLabel,
      studentName,
    });
  }

  const escalationDuration = room.admin?.escalation_config?.issue_duration
    ? Number(room.admin.escalation_config.issue_duration)
    : null;

  let escalationSchedule = { scheduled: false, reason: 'NOT_CONFIGURED' };
  if (escalationDuration && escalationDuration > 0) {
    escalationSchedule = await queues.scheduleEscalationJobs(
      createdIssue.id,
      room.admin_id,
      escalationDuration
    );
  }

  const meta = await metadata.getIssueMetadata(createdIssue.id);
  const formatted = formatIssue(createdIssue, meta);

  return {
    issueId: createdIssue.id,
    status: createdIssue.status,
    ...formatted,
    escalationSchedule,
  };
}

export async function listStudentIssues(studentId, query = {}, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const { page, limit, skip } = parsePagination(query);

  const where = {
    student_id: studentId,
    ...(query.status ? { status: query.status } : {}),
  };

  const [total, issues] = await Promise.all([
    db.issue.count({ where }),
    db.issue.findMany({
      where,
      skip,
      take: limit,
      include: {
        room: true,
        worker: { select: WORKER_SAFE_SELECT },
      },
    }),
  ]);

  return {
    items: await enrichIssues(issues, metadata),
    pagination: buildPaginationMeta(total, page, limit),
  };
}

export async function getStudentIssueById(studentId, issueId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);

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
  if (issue.student_id !== studentId) {
    throw new ApiError(403, 'You can only access your own complaints');
  }

  const [meta, history] = await Promise.all([
    metadata.getIssueMetadata(issueId),
    metadata.getIssueHistory(issueId),
  ]);

  return {
    ...formatIssue(issue, meta),
    history: history.length > 0 ? history : buildFallbackHistory(issue),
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
    },
  });

  if (!issue) {
    throw new ApiError(404, 'Complaint not found');
  }
  if (issue.student_id !== studentId) {
    throw new ApiError(403, 'You can only view history for your own complaints');
  }

  const history = await metadata.getIssueHistory(issueId);
  return {
    issueId,
    status: issue.status,
    history: history.length > 0 ? history : buildFallbackHistory(issue),
  };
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

export async function listWorkerIssues(workerId, query = {}, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const { page, limit, skip } = parsePagination(query);

  const where = {
    worker_id: workerId,
    ...(query.status ? { status: query.status } : {}),
  };

  const [total, issues] = await Promise.all([
    db.issue.count({ where }),
    db.issue.findMany({
      where,
      skip,
      take: limit,
      include: {
        room: true,
        student: { select: STUDENT_SAFE_SELECT },
      },
    }),
  ]);

  return {
    items: await enrichIssues(issues, metadata),
    pagination: buildPaginationMeta(total, page, limit),
  };
}

async function getWorkerOwnedIssue(db, workerId, issueId) {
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
  if (issue.worker_id !== workerId) {
    throw new ApiError(403, 'This complaint is not assigned to you');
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

  return {
    ...formatIssue(issue, meta),
    history: history.length > 0 ? history : buildFallbackHistory(issue),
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

  return formatIssue(issue, nextMeta);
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

  const workerName = issue.worker
    ? `${issue.worker.first_name} ${issue.worker.last_name}`.trim()
    : 'Assigned Worker';
  const workerEmail = issue.worker?.email || '';

  // Clear worker_id while keeping Issue.status = REVIEW so the complaint remains open for Admin.
  const updated = await db.$transaction(async (tx) => {
    return tx.issue.update({
      where: { id: issue.id },
      data: {
        worker_id: null,
        status: 'REVIEW',
      },
      include: {
        room: true,
        worker: { select: WORKER_SAFE_SELECT },
        student: { select: STUDENT_SAFE_SELECT },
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

  await queues.enqueueEmailJob('WORKER_REJECTED_ADMIN', {
    issueId: updated.id,
    adminId: updated.room.admin_id,
    title: updated.title,
    description: updated.desc,
    roomLabel: buildRoomLabel(updated.room),
    workerName,
    workerEmail,
    reason: payload.reason,
  });

  return formatIssue(updated, nextMeta);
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

  return formatIssue(issue, nextMeta);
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

// ============================================================================
// ADMIN COMPLAINT & DASHBOARD OPERATIONS
// ============================================================================

export async function getAdminDashboard(adminId, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);

  const issueScope = { room: { admin_id: adminId } };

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
  };
}

export async function listAdminIssues(adminId, query = {}, deps = {}) {
  const { db, metadata } = getIssueDependencies(deps);
  const { page, limit, skip } = parsePagination(query);

  const where = {
    room: { admin_id: adminId },
    ...(query.status ? { status: query.status } : {}),
    ...(query.unassignedOnly ? { worker_id: null } : {}),
    ...(query.roomId ? { room_id: query.roomId } : {}),
    ...(query.workerId ? { worker_id: query.workerId } : {}),
  };

  if (query.escalatedOnly) {
    const allMatching = await db.issue.findMany({
      where,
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

async function getAdminOwnedIssue(db, adminId, issueId) {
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

  const updated = await db.issue.update({
    where: { id: issue.id },
    data: { status: 'REJECTED' },
    include: {
      room: true,
      worker: { select: WORKER_SAFE_SELECT },
      student: { select: STUDENT_SAFE_SELECT },
    },
  });

  await queues.cancelEscalationJobs(issue.id);

  const nextMeta = await metadata.updateIssueMetadata(issue.id, {
    workflowState: WORKFLOW_STATES.REJECTED,
    adminRejectionReason: payload.reason,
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

  return formatIssue(updated, nextMeta);
}
