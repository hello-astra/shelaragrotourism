import crypto from 'node:crypto';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import mongoose from 'mongoose';
import { MulterError } from 'multer';
import { isProd } from '@/config/env';
import { runWithContext } from '@/core/context';
import { AppError, isDuplicateKeyError } from '@/core/errors';
import { logger } from '@/core/logger';

/** Assigns a request id (honours an incoming X-Request-Id) and binds it to async context. */
export const requestContext: RequestHandler = (req, res, next) => {
  const incoming = req.header('X-Request-Id');
  const requestId = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  runWithContext({ requestId, ip: req.ip }, () => next());
};

/**
 * Removes keys that could be interpreted as MongoDB operators ($gt, $where, a.b)
 * from request bodies. zod schemas reject unknown shapes as well; this is defence in depth.
 */
function stripOperators(value: unknown, depth = 0): unknown {
  if (depth > 20 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => stripOperators(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.startsWith('$') || k.includes('.')) continue;
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = stripOperators(v, depth + 1);
  }
  return out;
}

export const sanitizeBody: RequestHandler = (req, _res, next) => {
  // Raw bodies (webhooks) are verified byte-for-byte and parsed by their adapter.
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) req.body = stripOperators(req.body);
  next();
};

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: { code: 'ROUTE_NOT_FOUND', message: `No route for ${req.method} ${req.path}`, requestId: res.locals.requestId },
  });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = res.locals.requestId as string | undefined;
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong. Please try again.';
  let details: unknown;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof mongoose.Error.VersionError) {
    status = 409;
    code = 'CONCURRENT_MODIFICATION';
    message = 'This record was changed by someone else. Reload and try again.';
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'Invalid data';
    details = Object.values(err.errors).map((e) => ({ path: e.path, message: e.message }));
  } else if (err instanceof mongoose.Error.CastError) {
    status = 400;
    code = 'INVALID_ID';
    message = `Invalid value for ${err.path}`;
  } else if (isDuplicateKeyError(err)) {
    status = 409;
    code = 'DUPLICATE';
    message = 'A record with the same unique value already exists';
  } else if (err instanceof MulterError) {
    status = 400;
    code = 'UPLOAD_ERROR';
    message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : err.message;
  } else if ((err as { type?: string })?.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Request body is not valid JSON';
  } else if ((err as { type?: string })?.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body is too large';
  }

  if (status >= 500) {
    logger.error({ err, requestId, method: req.method, path: req.originalUrl }, 'unhandled error');
  } else if (status !== 401 && status !== 404) {
    logger.debug({ code, requestId, path: req.originalUrl }, message);
  }

  if (res.headersSent) return;
  res.status(status).json({
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
      ...(status >= 500 && !isProd && err instanceof Error ? { debug: err.message } : {}),
      requestId,
    },
  });
};
