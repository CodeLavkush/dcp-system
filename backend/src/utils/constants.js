export const USER_ROLES = Object.freeze({
  STUDENT: 'STUDENT',
  WORKER: 'WORKER',
  ADMIN: 'ADMIN',
});

export const SINGLETON_ADMIN_ID = 'admin';

export const BUILDING_TYPES = Object.freeze(['OLD', 'NEW']);

export const COURSES = Object.freeze([
  'BBI',
  'BMS',
  'BBA',
  'BSCI',
  'BSCIIT',
  'BSCIDS',
  'BCOM',
  'OTHER',
]);

export const DEPARTMENTS = Object.freeze(['COMMERCE', 'OTHER', 'SCIENCE']);

export const ISSUE_STATUSES = Object.freeze(['RESOLVED', 'REJECTED', 'REVIEW']);

export const WORKER_ROLES = Object.freeze([
  'CLEANER',
  'TECHNICIAN',
  'PLUMBER',
  'ELECTRICIAN',
  'OTHER',
]);

export const ROOM_TYPES = Object.freeze([
  'CLASSROOM',
  'LAB',
  'STAFFROOM',
  'OFFICE',
]);

export const WORKFLOW_STATES = Object.freeze({
  ASSIGNED_TO_WORKER: 'ASSIGNED_TO_WORKER',
  ROUTED_TO_ADMIN: 'ROUTED_TO_ADMIN',
  ACCEPTED: 'ACCEPTED',
  IN_PROGRESS: 'IN_PROGRESS',
  ON_HOLD: 'ON_HOLD',
  RESOLVED: 'RESOLVED',
  REJECTED: 'REJECTED',
});

export const WORKER_UPDATABLE_STATES = Object.freeze([
  WORKFLOW_STATES.ACCEPTED,
  WORKFLOW_STATES.IN_PROGRESS,
  WORKFLOW_STATES.ON_HOLD,
  WORKFLOW_STATES.RESOLVED,
]);

export const ESCALATION_LEVELS = Object.freeze({
  MIDDLE: 'MIDDLE',
  TOP: 'TOP',
});

export const QUEUE_NAMES = Object.freeze({
  EMAIL: 'dcp-email-notifications',
  ESCALATION: 'dcp-issue-escalations',
});

export const ALLOWED_IMAGE_MIMES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
