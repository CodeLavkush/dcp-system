import { WORKFLOW_STATES } from '../utils/constants.js';

export const STUDENT_SAFE_SELECT = Object.freeze({
  id: true,
  first_name: true,
  last_name: true,
  email: true,
  roll_no: true,
  department: true,
  course: true,
});

export const WORKER_SAFE_SELECT = Object.freeze({
  id: true,
  admin_id: true,
  first_name: true,
  last_name: true,
  email: true,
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

export function formatStudentSummary(student) {
  if (!student) return null;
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
  const base = {
    id: worker.id,
    adminId: worker.admin_id,
    firstName: worker.first_name,
    lastName: worker.last_name,
    email: worker.email,
    role: worker.role ?? null,
  };

  if (options.includeAuthRole) {
    return {
      id: worker.id,
      adminId: worker.admin_id,
      firstName: worker.first_name,
      lastName: worker.last_name,
      email: worker.email,
      workerRole: worker.role ?? null,
      role: 'WORKER',
    };
  }

  return base;
}

export function formatAdmin(admin) {
  if (!admin) return null;
  return {
    id: admin.id,
    role: 'ADMIN',
  };
}

export function formatRoom(room, workers = undefined) {
  if (!room) return null;
  const workerIds = Array.isArray(room.worker_id) ? room.worker_id : [];
  return {
    id: room.id,
    adminId: room.admin_id,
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
    adminId: config.admin_id,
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

export function formatIssue(issue, metadata = null) {
  if (!issue) return null;
  const escalation = metadata?.escalation || {
    middleSent: false,
    middleSentAt: null,
    topSent: false,
    topSentAt: null,
  };

  return {
    id: issue.id,
    roomId: issue.room_id,
    workerId: issue.worker_id ?? null,
    studentId: issue.student_id,
    title: issue.title,
    description: issue.desc ?? null,
    status: issue.status,
    workflowState: metadata?.workflowState || deriveDefaultWorkflowState(issue),
    routedTo: issue.worker_id ? 'WORKER' : 'ADMIN',
    image: metadata?.image ?? null,
    rejectionReason: metadata?.rejectionReason ?? null,
    adminRejectionReason: metadata?.adminRejectionReason ?? null,
    progressNote: metadata?.progressNote ?? null,
    resolutionNote: metadata?.resolutionNote ?? null,
    escalation,
    ...(issue.room !== undefined ? { room: formatRoom(issue.room) } : {}),
    ...(issue.worker !== undefined
      ? { worker: issue.worker ? formatWorker(issue.worker) : null }
      : {}),
    ...(issue.student !== undefined
      ? { student: issue.student ? formatStudentSummary(issue.student) : null }
      : {}),
  };
}
