import { http } from './client';
import type { ApiEnvelope, HealthStatus } from './types';

/** GET /health — public liveness/database probe (no authentication). */
export async function getHealth(): Promise<HealthStatus> {
  const response = await http.get<ApiEnvelope<HealthStatus>>('/health');
  return response.data;
}
