import env from '../config/env.js';
import {
  buildCanonicalIssueImageUrl,
  extractIssueFileName,
} from '../services/storage.service.js';
import {
  SINGLETON_ADMIN_ID,
  USER_ROLES,
  WORKFLOW_STATES,
} from '../utils/constants.js';

export const STUDENT_SAFE_SELECT = Object.freeze({
  id: true,
  first_name: true,
  last_name: true,
  email: true,
  roll_no: true,
  department: true,
  course: true,
});

export const STUDENT_WORKER_VIEW_SELECT = Object.freeze({
  id: true,
  first_name: true,
  last_name: true,
});

export const WORKER_SAFE_SELECT = Object.freeze({
  id: true,
  first_name: true,
  last_name: true,
  email: true,
  role: true,
});

export const WORKER_PUBLIC_SELECT = Object.freeze({
  id: true,
  first_name: true,
  last_name: true,
  role: true,
});

export function formatStudent(student) {
  if (!student) return null;
  return {
    id: student.id,
    firstName: student.first_name,
    lastName: student.last_name,
    email: student.email,
    rollNo: student.roll_no ?? 0,
    department: student.department ?? null,
    course: student.course ?? null,
    role: 'STUDENT',
  };
}

export function formatStudentSummary(student, viewerRole = USER_ROLES.ADMIN) {
  if (!student) return null;
  if (viewerRole === USER_ROLES.WORKER) {
    return {
      id: student.id,
      firstName: student.first_name,
      lastName: student.last_name,
    };
  }
  return {
    id: student.id,
    firstName: student.first_name,
    lastName: student.last_name,
    email: student.email,
    rollNo: student.roll_no ?? 0,
    department: student.department ?? null,
    course: student.course ?? null,
  };
}

export function formatWorker(worker, options = {}) {
  if (!worker) return null;

  const workTypes = Array.isArray(options.workTypes)
    ? options.workTypes
    : Array.isArray(worker.workTypes)
      ? worker.workTypes
      : [];

  if (options.publicOnly) {
    return {
      id: worker.id,
      firstName: worker.first_name,
      lastName: worker.last_name,
      role: worker.role ?? null,
    };
  }

  const base = {
    id: worker.id,
    firstName: worker.first_name,
    lastName: worker.last_name,
    email: worker.email,
    role: worker.role ?? null,
    workTypes,
  };

  if (options.includeAuthRole) {
    return {
      id: worker.id,
      firstName: worker.first_name,
      lastName: worker.last_name,
      email: worker.email,
      workerRole: worker.role ?? null,
      role: 'WORKER',
      workTypes,
    };
  }

  return base;
}

export function formatAdmin() {
  return {
    id: SINGLETON_ADMIN_ID,
    role: USER_ROLES.ADMIN,
  };
}

export function formatRoom(room, workers = undefined, options = {}) {
  if (!room) return null;
  const workerIds = Array.isArray(room.worker_id) ? room.worker_id : [];

  if (options.publicOnly) {
    return {
      id: room.id,
      roomNo: room.room_no ?? null,
      roomType: room.room_type,
      floorNo: room.floor_no,
      buildingType: room.building_type ?? null,
      workerCount: workerIds.length,
      hasAvailableWorkers: workerIds.length > 0,
    };
  }

  return {
    id: room.id,
    roomNo: room.room_no ?? null,
    roomType: room.room_type,
    floorNo: room.floor_no,
    buildingType: room.building_type ?? null,
    workerIds,
    workerCount: workerIds.length,
    hasAvailableWorkers: workerIds.length > 0,
    ...(workers !== undefined ? { workers: workers.map((w) => formatWorker(w)) } : {}),
  };
}

export function formatEscalationConfig(config) {
  if (!config) return null;
  return {
    id: config.id,
    middleLevel: config.middle_level,
    topLevel: config.top_level,
    issueDuration:
      config.issue_duration !== null && config.issue_duration !== undefined
        ? Number(config.issue_duration)
        : null,
  };
}

export function deriveDefaultWorkflowState(issue) {
  if (!issue) return WORKFLOW_STATES.ASSIGNED_TO_WORKER;
  if (issue.status === 'RESOLVED') return WORKFLOW_STATES.RESOLVED;
  if (issue.status === 'REJECTED') return WORKFLOW_STATES.REJECTED;
  return issue.worker_id
    ? WORKFLOW_STATES.ASSIGNED_TO_WORKER
    : WORKFLOW_STATES.ROUTED_TO_ADMIN;
}

export function isWorkerEscalated(issue, metadata = null, nowMs = Date.now()) {
  if (!issue) return false;
  const escalation = metadata?.escalation || {};
  if (escalation.middleSent || escalation.topSent) {
    return true;
  }

  const isClosed = issue.status === 'RESOLVED' || issue.status === 'REJECTED';
  const rawTimer = metadata?.timer;
  const durationSeconds = Number(rawTimer?.durationSeconds);
  if (
    !isClosed &&
    rawTimer &&
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0
  ) {
    const middleMs = Date.parse(rawTimer.middleDeadlineAt);
    if (Number.isFinite(middleMs) && nowMs >= middleMs) {
      return true;
    }
  }

  return false;
}

export function isTopEscalated(issue, metadata = null, nowMs = Date.now()) {
  if (!issue) return false;
  const escalation = metadata?.escalation || {};
  if (escalation.topSent) {
    return true;
  }

  const isClosed = issue.status === 'RESOLVED' || issue.status === 'REJECTED';
  const rawTimer = metadata?.timer;
  const durationSeconds = Number(rawTimer?.durationSeconds);
  if (
    !isClosed &&
    rawTimer &&
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0
  ) {
    const topMs = Date.parse(rawTimer.topDeadlineAt);
    if (Number.isFinite(topMs) && nowMs >= topMs) {
      return true;
    }
  }

  return false;
}

export function isIssueEscalatedForRole(
  issue,
  metadata = null,
  role = USER_ROLES.ADMIN,
  nowMs = Date.now()
) {
  if (role === USER_ROLES.ADMIN) {
    return isTopEscalated(issue, metadata, nowMs);
  }
  if (role === USER_ROLES.WORKER) {
    return isWorkerEscalated(issue, metadata, nowMs);
  }
  return false;
}

export function isIssueEscalated(issue, metadata = null, nowMs = Date.now()) {
  return isWorkerEscalated(issue, metadata, nowMs);
}

function formatTimerForRole(issue, metadata, viewerRole, nowMs = Date.now()) {
  if (viewerRole !== USER_ROLES.ADMIN && viewerRole !== USER_ROLES.WORKER) {
    return undefined;
  }

  const rawTimer = metadata?.timer;
  const durationSeconds = Number(rawTimer?.durationSeconds);
  if (!rawTimer || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return null;
  }

  const isClosed = issue.status === 'RESOLVED' || issue.status === 'REJECTED';

  const escalated = isWorkerEscalated(issue, metadata, nowMs);
  const topEscalated = isTopEscalated(issue, metadata, nowMs);

  const isAdmin = viewerRole === USER_ROLES.ADMIN;

  return {
    durationSeconds,
    startedAt: rawTimer.startedAt,
    middleDeadlineAt: rawTimer.middleDeadlineAt,
    ...(isAdmin ? { topDeadlineAt: rawTimer.topDeadlineAt } : {}),
    stoppedAt: rawTimer.stoppedAt || (isClosed ? metadata?.updatedAt || null : null),
    escalated,
    ...(isAdmin ? { topEscalated } : {}),
    serverTime: new Date(nowMs).toISOString(),
  };
}

export function formatIssueImage(rawImage, appEnv = env) {
  if (!rawImage || typeof rawImage !== 'object') {
    return null;
  }

  let fileName = extractIssueFileName(rawImage.objectKey);
  if (!fileName && typeof rawImage.url === 'string') {
    const urlMatch =
      /\/issues\/([a-zA-Z0-9-]+\.(?:jpg|jpeg|png|webp|gif))(?:\?.*)?$/i.exec(
        rawImage.url.trim()
      );
    if (urlMatch) {
      fileName = urlMatch[1];
    }
  }

  if (!fileName) {
    return null;
  }

  const objectKey = `issues/${fileName}`;
  const canonicalUrl = buildCanonicalIssueImageUrl(objectKey, appEnv);

  return {
    objectKey,
    url: canonicalUrl,
    ...(rawImage.mimeType ? { mimeType: rawImage.mimeType } : {}),
    ...(rawImage.size !== undefined && rawImage.size !== null
      ? { size: rawImage.size }
      : {}),
    ...(rawImage.storageProvider
      ? { storageProvider: rawImage.storageProvider }
      : {}),
  };
}

export function formatIssue(issue, metadata = null, options = {}) {
  if (!issue) return null;
  const viewerRole = options.viewerRole || USER_ROLES.ADMIN;
  const isAdmin = viewerRole === USER_ROLES.ADMIN;
  const isStudent = viewerRole === USER_ROLES.STUDENT;
  const nowMs = Date.now();

  const escalation = metadata?.escalation || {
    middleSent: false,
    middleSentAt: null,
    topSent: false,
    topSentAt: null,
  };
  const formattedTimer = formatTimerForRole(issue, metadata, viewerRole, nowMs);
  const workerEscalatedState = isWorkerEscalated(issue, metadata, nowMs);
  const topEscalatedState = isTopEscalated(issue, metadata, nowMs);

  const formattedRoom =
    issue.room !== undefined
      ? formatRoom(issue.room, undefined, { publicOnly: !isAdmin })
      : undefined;

  const formattedWorker =
    issue.worker !== undefined
      ? issue.worker
        ? formatWorker(issue.worker, { publicOnly: isStudent })
        : null
      : undefined;

  const formattedStudent =
    !isStudent && issue.student !== undefined
      ? issue.student
        ? formatStudentSummary(issue.student, viewerRole)
        : null
      : undefined;

  return {
    id: issue.id,
    roomId: issue.room_id,
    workerId: issue.worker_id ?? null,
    studentId: issue.student_id,
    title: issue.title,
    description: issue.desc ?? null,
    status: issue.status,
    ...(issue.created_at
      ? {
          createdAt:
            issue.created_at instanceof Date
              ? issue.created_at.toISOString()
              : issue.created_at,
        }
      : {}),
    workflowState: metadata?.workflowState || deriveDefaultWorkflowState(issue),
    workType: metadata?.workType ?? null,
    routedTo: issue.worker_id ? 'WORKER' : 'ADMIN',
    image: formatIssueImage(metadata?.image ?? null, options.env || env),
    ...(!isStudent ? { rejectionReason: metadata?.rejectionReason ?? null } : {}),
    adminRejectionReason: metadata?.adminRejectionReason ?? null,
    progressNote: metadata?.progressNote ?? null,
    resolutionNote: metadata?.resolutionNote ?? null,
    ...(formattedTimer !== undefined ? { timer: formattedTimer } : {}),
    ...(!isStudent ? { isEscalated: workerEscalatedState } : {}),
    ...(isAdmin ? { isTopEscalated: topEscalatedState } : {}),
    ...(isAdmin ? { escalation } : {}),
    ...(formattedRoom !== undefined ? { room: formattedRoom } : {}),
    ...(formattedWorker !== undefined ? { worker: formattedWorker } : {}),
    ...(formattedStudent !== undefined ? { student: formattedStudent } : {}),
  };
}

export function formatHistoryForRole(history = [], viewerRole = USER_ROLES.ADMIN) {
  if (!Array.isArray(history)) return [];
  if (viewerRole === USER_ROLES.ADMIN) {
    return history;
  }

  return history
    .filter(
      (event) =>
        event?.type !== 'ESCALATED_MIDDLE' && event?.type !== 'ESCALATED_TOP'
    )
    .map((event) => {
      if (viewerRole === USER_ROLES.STUDENT) {
        if (event.type === 'WORKER_REJECTED') {
          return {
            id: event.id,
            issueId: event.issueId,
            type: event.type,
            actorRole: 'SYSTEM',
            actorId: null,
            message: 'Complaint reassigned to Admin for review',
            details: {},
            createdAt: event.createdAt ?? null,
          };
        }
        if (event.type === 'WORKER_REMOVED_ROUTED_TO_ADMIN') {
          return {
            ...event,
            actorId: null,
            details: {},
          };
        }
      }
      return event;
    });
}
