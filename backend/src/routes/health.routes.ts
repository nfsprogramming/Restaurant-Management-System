import { Router } from 'express';
import { getHealth } from '../controllers/health.controller.js';
import { getReadiness } from '../controllers/readiness.controller.js';

export const healthRouter = Router();
healthRouter.get('/', getHealth);
healthRouter.get('/ready', getReadiness);