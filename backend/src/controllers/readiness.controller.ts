import type { RequestHandler } from 'express';
import { successResponse } from '../utils/response.js';
import { getReadinessStatus } from '../services/readiness.service.js';

export const getReadiness: RequestHandler = async (_req, res, next) => {
  try {
    const status = await getReadinessStatus();
    const httpStatus = status.ready ? 200 : 503;
    res.status(httpStatus).json(successResponse(status));
  } catch (err) {
    next(err);
  }
};