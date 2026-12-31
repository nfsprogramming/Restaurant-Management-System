import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { errorResponse } from '../utils/response.js';

export interface RateLimiterOptions {
  windowMs: number;
  limit: number;
  message?: string;
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res
        .status(429)
        .json(
          errorResponse(
            'RATE_LIMITED',
            options.message ?? 'Too many authentication attempts. Please try again later.',
          ),
        );
    },
  });
}

/** Login brute-force protection — configured via RATE_LIMIT_* env vars. */
export const loginRateLimiter = createRateLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
});

/** General API DoS/scraping protection — configured via API_RATE_LIMIT_* env vars. */
export const apiRateLimiter = createRateLimiter({
  windowMs: env.API_RATE_LIMIT_WINDOW_MS,
  limit: env.API_RATE_LIMIT_MAX,
  message: 'Too many requests. Please slow down and try again shortly.',
});
