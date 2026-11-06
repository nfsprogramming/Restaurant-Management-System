import { pingDatabase } from '../config/database.js';
import { env } from '../config/env.js';

export interface HealthStatus {
  status: 'ok';
  timestamp: string;
  environment: string;
  uptimeSeconds: number;
  database: 'connected' | 'unreachable';
}

/**
 * Liveness + informational database status.
 * Returns 200 even when the database is unreachable (runtime DB loss should not
 * fail liveness probes); the `database` field exposes connectivity.
 */
export async function getHealthStatus(): Promise<HealthStatus> {
  const connected = await pingDatabase();
  return {
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    uptimeSeconds: Math.round(process.uptime()),
    database: connected ? 'connected' : 'unreachable',
  };
}
