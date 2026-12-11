import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { ApiError } from './domain.js';

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: 'Route not found' },
  });
};

function bodyErrorType(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'type' in error
    ? error.type
    : undefined;
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof ApiError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', details: error.issues.map(i => ({ path: i.path.join('.'), message: i.message })) } });
    return;
  }
  const sqlCode = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (sqlCode === '23505') {
    res.status(409).json({ error: { code: 'CONFLICT', message: 'A registration, membership, invitation, assignment or account already exists' } }); return;
  }
  if (sqlCode === '23503' || sqlCode === '23514' || sqlCode === '22P02') {
    res.status(400).json({ error: { code: 'INVALID_REFERENCE', message: 'Invalid reference or database constraint' } }); return;
  }

  if (error instanceof SyntaxError && bodyErrorType(error) === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON' } });
    return;
  }
  if (bodyErrorType(error) === 'entity.too.large') {
    res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'JSON body exceeds the 100 KB limit' } });
    return;
  }

  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An internal server error occurred' },
  });
};
