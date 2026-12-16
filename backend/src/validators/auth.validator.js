import { z } from 'zod';
import { COURSES, DEPARTMENTS } from '../utils/constants.js';

export const optionalInt = (schema = z.coerce.number().int()) =>
  z.preprocess(
    (val) => (val === '' || val === undefined || val === null ? undefined : val),
    schema.optional()
  );

export const optionalBool = () =>
  z.preprocess((val) => {
    if (val === '' || val === undefined || val === null) return undefined;
    if (val === true || val === 'true' || val === '1') return true;
    if (val === false || val === 'false' || val === '0') return false;
    return val;
  }, z.boolean().optional());

export const optionalEnum = (values) =>
  z.preprocess(
    (val) => (val === '' || val === undefined || val === null ? undefined : val),
    z.enum(values).optional()
  );

export const paginationQueryFields = {
  page: optionalInt(z.coerce.number().int().min(1).max(10000)),
  limit: optionalInt(z.coerce.number().int().min(1).max(100)),
};

export const studentRegisterSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(120),
  lastName: z.string().trim().min(1, 'Last name is required').max(120),
  email: z.string().trim().toLowerCase().email('Valid email is required').max(120),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password cannot exceed 128 characters'),
  rollNo: z.coerce.number().int().min(0).optional(),
  department: z.enum(DEPARTMENTS).optional().nullable(),
  course: z.enum(COURSES).optional().nullable(),
});

export const emailPasswordLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Valid email is required').max(120),
  password: z.string().min(1, 'Password is required').max(128),
});

export const adminLoginSchema = z.object({
  secretCode: z.string().min(1, 'Admin secret code is required').max(255),
  adminId: z.string().uuid('Invalid adminId UUID').optional(),
});
