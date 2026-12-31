import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { createCorsOptions } from './config/cors.js';
import { env } from './config/env.js';
import { openApiDocument } from './docs/openapi.js';
import { errorHandler } from './middleware/errorHandler.js';
import { notFound } from './middleware/notFound.js';
import { apiRateLimiter } from './middleware/rateLimit.js';
import { requestContext } from './middleware/requestContext.js';
import { requestLogger } from './middleware/requestLogger.js';
import {
  metricsHandler,
  metricsMiddleware,
  registerEventMetrics,
} from './metrics/index.js';
import { registerNotificationDispatcher } from './notifications/dispatcher.js';
import { registerFlowAlerts } from './notifications/flow-alerts.js';
import { healthRouter } from './routes/health.routes.js';
import { apiRouter } from './routes/index.js';

const corsOptions = createCorsOptions(env.CORS_ORIGIN);

/**
 * Strict CSP for API responses — no inline scripts, no eval.
 * Only Swagger UI gets a relaxed policy via docsCsp middleware.
 */
const apiCsp: RequestHandler = (_req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; '),
  );
  next();
};

/**
 * Swagger UI needs inline scripts/styles that the strict API CSP disallows.
 * The relaxed policy is applied only to /api-docs responses; API responses
 * keep the strict helmet CSP.
 */
const docsCsp: RequestHandler = (_req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; '),
  );
  next();
};

/**
 * Additional security headers for all responses.
 */
const securityHeaders: RequestHandler = (_req, res, next) => {
  // HSTS — only in production (handled by reverse proxy in practice, but set here for defense in depth)
  if (env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  // Prevent MIME type sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Prevent clickjacking
  res.setHeader('X-Frame-Options', 'DENY');
  // Referrer policy
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Permissions policy — restrict browser features
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), payment=()');
  // Cross-origin policies
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  next();
};

export function createApp(): Express {
  const app = express();

  // Phase 11: domain events → notification rows. Guarded (idempotent), so the
  // many createApp() calls in one test process subscribe exactly once.
  registerNotificationDispatcher();
  registerFlowAlerts();
  // Phase 19: same events feed realtime/observability gauges.
  registerEventMetrics();

  app.disable('x-powered-by');
  // Behind a reverse proxy, rate limiting needs the real client IP.
  if (env.TRUST_PROXY_HOPS > 0) app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(helmet({
    contentSecurityPolicy: false, // We set CSP manually via apiCsp/docsCsp
    crossOriginEmbedderPolicy: false, // We set COEP/COOP manually
    hsts: env.NODE_ENV === 'production', // HSTS in production
    noSniff: true,
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    permittedCrossDomainPolicies: false,
    xssFilter: true,
  }));
  app.use(cors(corsOptions));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Security headers for all responses
  app.use(securityHeaders);
  // Strict CSP for API routes (applied before apiRouter)
  app.use('/api', apiCsp);

  app.use(requestContext);
  app.use(requestLogger);
  app.use(metricsMiddleware);

  const enableApiDocs = env.ENABLE_API_DOCS ?? env.NODE_ENV !== 'production';
  if (enableApiDocs) {
    app.use('/api-docs', docsCsp, swaggerUi.serve, swaggerUi.setup(openApiDocument));
    app.get('/openapi.json', (_req, res) => {
      res.json(openApiDocument);
    });
  }

  app.use('/health', healthRouter);
  // Prometheus scrape endpoint (protected by METRICS_TOKEN in production;
  // also blocked at edge by deploy/Caddyfile)
  app.get('/metrics', apiRateLimiter, metricsHandler);
  app.use('/api/v1', apiRateLimiter, apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
