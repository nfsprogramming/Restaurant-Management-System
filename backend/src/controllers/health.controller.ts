import type { RequestHandler } from 'express';
import { successResponse } from '../utils/response.js';
import { getHealthStatus } from '../services/health.service.js';

export const getHealth: RequestHandler = async (_req, res, next) => {
  try {
    res.json(successResponse(await getHealthStatus()));
  } catch (err) {
    next(err);
  }
};
