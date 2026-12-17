import { Prisma } from '@prisma/client';
import multer from 'multer';
import { ZodError } from 'zod';
import env from '../config/env.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';

export function notFoundHandler(req, _res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(err, req, res, _next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let errors = Array.isArray(err.errors) ? err.errors : [];

  if (err instanceof ZodError) {
    statusCode = 400;
    message = 'Validation failed';
    errors = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
  } else if (err instanceof multer.MulterError) {
    statusCode = 400;
    if (err.code === 'LIMIT_FILE_SIZE') {
      message = `Uploaded file exceeds maximum allowed size of ${env.MAX_UPLOAD_SIZE_MB} MB`;
    } else {
      message = err.message;
    }
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      statusCode = 409;
      message = 'A record with the same unique identifier already exists';
    } else if (err.code === 'P2025') {
      statusCode = 404;
      message = 'Requested resource was not found';
    } else if (err.code === 'P2003') {
      statusCode = 409;
      message = 'Operation violates a database reference constraint';
    } else {
      statusCode = 400;
      message = 'Database request error';
    }
  } else if (
    err?.type === 'entity.parse.failed' ||
    (err instanceof SyntaxError && err.status === 400 && 'body' in err)
  ) {
    statusCode = 400;
    message = 'Invalid JSON request payload';
  }

  if (statusCode >= 500) {
    logger.error('Unhandled request error', {
      method: req.method,
      path: req.originalUrl,
      statusCode,
      error: err.message,
      stack: env.NODE_ENV === 'development' ? err.stack : undefined,
    });
    if (env.NODE_ENV === 'production' && !(err instanceof ApiError)) {
      message = 'Internal server error';
    }
  }

  return res.status(statusCode).json({
    success: false,
    message,
    ...(errors.length > 0 ? { errors } : {}),
    ...(env.NODE_ENV === 'development' && statusCode >= 500 ? { stack: err.stack } : {}),
  });
}
