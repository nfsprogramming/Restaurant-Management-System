import { pingDatabase } from '../config/database.js';
import { env } from '../config/env.js';

let shuttingDown = false;

export function setShuttingDown(value: boolean): void {
  shuttingDown = value;
}

export function isShuttingDown(): boolean {
  return shuttingDown;
}

export interface ReadinessStatus {
  ready: boolean;
  timestamp: string;
  environment: string;
  uptimeSeconds: number;
  database: 'connected' | 'unreachable';
  reason?: string;
}

/**
 * Readiness probe — returns 503 if not ready to serve traffic.
 * Checks: database connectivity, no active shutdown.
 */
export async function getReadinessStatus(): Promise<ReadinessStatus> {
  if (shuttingDown) {
    return {
      ready: false,
      timestamp: new Date().toISOString(),
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      database: 'unreachable',
      reason: 'shutting_down',
    };
  }

  const connected = await pingDatabase(1000);
  if (!connected) {
    return {
      ready: false,
      timestamp: new Date().toISOString(),
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      database: 'unreachable',
      reason: 'database_unreachable',
    };
  }

  return {
    ready: true,
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    uptimeSeconds: Math.round(process.uptime()),
    database: 'connected',
  };
}