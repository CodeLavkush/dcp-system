import { z } from 'zod';
import {
  BUILDING_TYPES,
  ISSUE_STATUSES,
  ROOM_TYPES,
} from '../utils/constants.js';
import {
  optionalBool,
  optionalEnum,
  paginationQueryFields,
} from './auth.validator.js';

export const workerIdParamSchema = z.object({
  workerId: z.string().uuid('Invalid workerId UUID'),
});

export const listAdminIssuesQuerySchema = z.object({
  status: optionalEnum(ISSUE_STATUSES),
  unassignedOnly: optionalBool(),
  escalatedOnly: optionalBool(),
  roomId: z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : v),
    z.string().uuid('Invalid roomId UUID').optional()
  ),
  workerId: z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : v),
    z.string().uuid('Invalid workerId UUID').optional()
  ),
  ...paginationQueryFields,
});

export const adminRejectIssueSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Rejection reason must be at least 3 characters')
    .max(1000, 'Rejection reason cannot exceed 1000 characters'),
});

export const adminResolveIssueSchema = z.object({
  resolutionNote: z.string().trim().max(1000).optional(),
});

export const createWorkerSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(120),
  lastName: z.string().trim().min(1, 'Last name is required').max(120),
  email: z.string().trim().toLowerCase().email('Valid email is required').max(120),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(120, 'Password cannot exceed 120 characters'),
  role: z.string().trim().min(1).max(120).optional().nullable(),
});

export const updateWorkerSchema = z
  .object({
    firstName: z.string().trim().min(1).max(120).optional(),
    lastName: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().toLowerCase().email().max(120).optional(),
    password: z.string().min(8).max(120).optional(),
    role: z.string().trim().min(1).max(120).optional().nullable(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const createRoomSchema = z.object({
  roomNo: z.coerce.number().int().min(0).optional().nullable(),
  roomType: z.enum(ROOM_TYPES),
  floorNo: z.coerce.number().int(),
  buildingType: z.enum(BUILDING_TYPES).optional().nullable(),
  workerIds: z.array(z.string().uuid('Invalid worker UUID')).optional().default([]),
});

export const updateRoomSchema = z
  .object({
    roomNo: z.coerce.number().int().min(0).optional().nullable(),
    roomType: z.enum(ROOM_TYPES).optional(),
    floorNo: z.coerce.number().int().optional(),
    buildingType: z.enum(BUILDING_TYPES).optional().nullable(),
    workerIds: z.array(z.string().uuid('Invalid worker UUID')).optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const updateRoomWorkersSchema = z.object({
  workerIds: z.array(z.string().uuid('Invalid worker UUID')),
});

export const updateEscalationConfigSchema = z.object({
  middleLevel: z
    .string()
    .trim()
    .toLowerCase()
    .email('middleLevel must be a valid email address')
    .max(120),
  topLevel: z
    .string()
    .trim()
    .toLowerCase()
    .email('topLevel must be a valid email address')
    .max(120),
  issueDuration: z.coerce
    .number()
    .int('issueDuration must be an integer number of seconds')
    .min(1, 'issueDuration must be at least 1 second')
    .max(315360000, 'issueDuration cannot exceed 10 years in seconds'),
});
