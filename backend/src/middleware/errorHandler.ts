import type { ErrorRequestHandler } from 'express';
import { AppError, ValidationError } from '../errors/AppError.js';
import { errorResponse } from '../utils/response.js';

/**
 * Central error handler.
 * - AppError subclasses map to their status/code.
 * - Prisma known request errors (P2002/P2025) map to 409/404 (duck-typed).
 * - Body-parser errors map to 400/413.
 * - Everything else becomes a generic 500 with no internal details.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ValidationError) {
    res.status(400).json(errorResponse(err.code, err.message, err.details));
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json(errorResponse(err.code, err.message));
    return;
  }

  const prismaCode = (err as { code?: unknown } | null)?.code;
  if (prismaCode === 'P2002') {
    res.status(409).json(errorResponse('CONFLICT', 'Resource already exists'));
    return;
  }
  if (prismaCode === 'P2025') {
    res.status(404).json(errorResponse('NOT_FOUND', 'Resource not found'));
    return;
  }
  if (prismaCode === 'P2003' || prismaCode === 'P2014') {
    res.status(409).json(errorResponse('CONFLICT', 'Operation conflicts with related records'));
    return;
  }

  const bodyParserType = (err as { type?: unknown } | null)?.type;
  if (bodyParserType === 'entity.parse.failed') {
    res.status(400).json(errorResponse('INVALID_JSON', 'Request body is not valid JSON'));
    return;
  }
  if (bodyParserType === 'entity.too.large') {
    res.status(413).json(errorResponse('PAYLOAD_TOO_LARGE', 'Request body too large'));
    return;
  }

  req.log?.error({ err }, 'unhandled error');
  res.status(500).json(errorResponse('INTERNAL_SERVER_ERROR', 'Internal server error'));
};
