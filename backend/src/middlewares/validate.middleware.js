import { ZodError } from 'zod';
import ApiError from '../utils/ApiError.js';

/**
 * Validate request parts (`body`, `params`, `query`) with Zod schemas.
 * Stores validated values on `req.validated` (avoiding Express 5 read-only `req.query`).
 * @param {{ body?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny }} schemas
 */
export function validate(schemas) {
  return (req, _res, next) => {
    try {
      const validated = {};

      if (schemas.params) {
        validated.params = schemas.params.parse(req.params);
      }
      if (schemas.query) {
        validated.query = schemas.query.parse(req.query);
      }
      if (schemas.body) {
        validated.body = schemas.body.parse(req.body ?? {});
        req.body = validated.body;
      }

      req.validated = {
        ...(req.validated || {}),
        ...validated,
      };
      return next();
    } catch (err) {
      if (err instanceof ZodError) {
        const errors = err.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        }));
        return next(new ApiError(400, 'Validation failed', errors));
      }
      return next(err);
    }
  };
}

export default validate;
