import { z } from 'zod';
import { ISSUE_STATUSES, WORKER_UPDATABLE_STATES } from '../utils/constants.js';
import { optionalEnum, paginationQueryFields } from './auth.validator.js';

export const listWorkerIssuesQuerySchema = z.object({
  status: optionalEnum(ISSUE_STATUSES),
  ...paginationQueryFields,
});

export const acceptIssueSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});

export const rejectIssueSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Rejection reason must be at least 3 characters')
    .max(1000, 'Rejection reason cannot exceed 1000 characters'),
});

export const updateIssueStatusSchema = z.object({
  status: z.enum(WORKER_UPDATABLE_STATES),
  note: z.string().trim().max(1000).optional(),
});

export const resolveIssueSchema = z.object({
  resolutionNote: z.string().trim().max(1000).optional(),
});
