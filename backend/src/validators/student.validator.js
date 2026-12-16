import { z } from 'zod';
import {
  BUILDING_TYPES,
  ISSUE_STATUSES,
  ROOM_TYPES,
} from '../utils/constants.js';
import {
  optionalEnum,
  optionalInt,
  paginationQueryFields,
} from './auth.validator.js';

export const roomIdParamSchema = z.object({
  roomId: z.string().uuid('Invalid roomId UUID'),
});

export const issueIdParamSchema = z.object({
  issueId: z.string().uuid('Invalid issueId UUID'),
});

export const listRoomsQuerySchema = z.object({
  roomType: optionalEnum(ROOM_TYPES),
  buildingType: optionalEnum(BUILDING_TYPES),
  floorNo: optionalInt(z.coerce.number().int()),
  roomNo: optionalInt(z.coerce.number().int()),
  ...paginationQueryFields,
});

export const createIssueSchema = z.object({
  roomId: z.string().uuid('Valid roomId UUID is required'),
  workerId: z.string().uuid('Invalid workerId UUID').optional().nullable(),
  title: z
    .string()
    .trim()
    .min(3, 'Complaint title must be at least 3 characters')
    .max(255, 'Complaint title cannot exceed 255 characters'),
  description: z
    .string()
    .trim()
    .max(5000, 'Description cannot exceed 5000 characters')
    .optional()
    .nullable(),
  imageUrl: z
    .string()
    .trim()
    .url('imageUrl must be a valid URL')
    .max(1000)
    .optional()
    .nullable(),
  imageKey: z.string().trim().min(1).max(500).optional().nullable(),
});

export const listMyIssuesQuerySchema = z.object({
  status: optionalEnum(ISSUE_STATUSES),
  ...paginationQueryFields,
});
