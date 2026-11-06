import pino from 'pino';
import { env } from './env.js';

const usePrettyPrint = env.NODE_ENV === 'development';

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'restaurant-backend', env: env.NODE_ENV },
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'password', 'token', 'accessToken'],
    censor: '[REDACTED]',
  },
  ...(usePrettyPrint
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'HH:MM:ss' },
        },
      }
    : {}),
});
