import { z } from 'zod';
import { COURSES, DEPARTMENTS } from '../utils/constants.js';
import {
  getUtf8ByteLength,
  isWhitespaceOnlySecret,
  MAX_BCRYPT_BYTES,
} from '../utils/password.js';

export const PG_INT4_MIN = -2147483648;
export const PG_INT4_MAX = 2147483647;

export const int4Schema = ({
  min = PG_INT4_MIN,
  max = PG_INT4_MAX,
  fieldName = 'Value',
} = {}) =>
  z.preprocess(
    (val) => {
      if (
        val === undefined ||
        val === null ||
        typeof val === 'boolean' ||
        (typeof val === 'string' && val.trim() === '')
      ) {
        return val === undefined ? undefined : NaN;
      }
      return val;
    },
    z.coerce
      .number()
      .int(`${fieldName} must be an integer`)
      .min(min, `${fieldName} must be at least ${min}`)
      .max(max, `${fieldName} cannot exceed ${max}`)
  );

export const nullableInt4Schema = (options = {}) =>
  z.union([z.null(), int4Schema(options)]).optional();

export const strongPasswordSchema = (label = 'Password', minLength = 8) =>
  z
    .string()
    .refine((val) => val.length > 0 && !isWhitespaceOnlySecret(val), {
      message: `${label} cannot be blank or whitespace only`,
    })
    .refine((val) => val.length >= minLength, {
      message: `${label} must be at least ${minLength} characters`,
    })
    .refine((val) => getUtf8ByteLength(val) <= MAX_BCRYPT_BYTES, {
      message: `${label} cannot exceed ${MAX_BCRYPT_BYTES} UTF-8 bytes`,
    });

export const loginSecretSchema = (label = 'Password') =>
  z
    .string()
    .refine((val) => val.length > 0 && !isWhitespaceOnlySecret(val), {
      message: `${label} cannot be blank or whitespace only`,
    })
    .refine((val) => getUtf8ByteLength(val) <= MAX_BCRYPT_BYTES, {
      message: `${label} cannot exceed ${MAX_BCRYPT_BYTES} UTF-8 bytes`,
    });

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
  password: strongPasswordSchema('Password', 8),
  rollNo: int4Schema({ min: 0, max: PG_INT4_MAX, fieldName: 'rollNo' }).optional(),
  department: z.enum(DEPARTMENTS).optional().nullable(),
  course: z.enum(COURSES).optional().nullable(),
});

export const emailPasswordLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Valid email is required').max(120),
  password: loginSecretSchema('Password'),
});

export const adminLoginSchema = z.object({
  secretCode: loginSecretSchema('Admin secret code'),
  adminId: z.string().uuid('Invalid adminId UUID').optional(),
});
