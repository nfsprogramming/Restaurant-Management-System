import type { Request, RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';
import { logger } from '../config/logger.js';

function pathname(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? '';
}

export const requestLogger: RequestHandler = pinoHttp({
  logger,
  genReqId: (req) => (req as Request).id ?? 'unknown',
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  autoLogging: {
    ignore: (req) => {
      const path = pathname(req.url);
      return path === '/health' || path === '/api/v1/health';
    },
  },
});
