import { http } from './client';
import type {
  AttentionItem,
  CommandCenterSection,
  CommandCenterSnapshot,
  OperationalState,
  RecentChange,
  SectionFreshness,
  SectionStatus,
} from './command-center-types';

/**
 * Restaurant Command Center client (Novelty 10).
 *
 * Every section is loaded through the same endpoint so the UI can either take
 * the whole snapshot or fail one card independently. `section` returns the
 * same envelope shape as the full snapshot, which keeps the renderer single-
 * path instead of one path per module.
 */

export type ConnectionState = 'CONNECTED' | 'DEGRADED' | 'OFFLINE';
export type { OperationalState, SectionStatus };

export interface CommandCenterSectionResponse<T = unknown> {
  generatedAt: string;
  operationalState: OperationalState;
  freshness: SectionFreshness;
  section: CommandCenterSection;
  status: SectionStatus;
  reason: string | null;
  data: T | null;
}

export { getPressureIndex } from './pressure';

/** GET /command-center — unified operational snapshot. */
export function getCommandCenter(): Promise<CommandCenterSnapshot> {
  return http.get<CommandCenterSnapshot>('/command-center');
}

/** GET /command-center?section= — a single module, for independent card loading. */
export function getCommandCenterSection<T = unknown>(
  section: CommandCenterSection,
): Promise<CommandCenterSectionResponse<T>> {
  return http.get<CommandCenterSectionResponse<T>>('/command-center', { section });
}

/** GET /command-center/attention — the derived attention queue on its own. */
export function getAttentionQueue(limit?: number): Promise<{
  generatedAt: string;
  total: number;
  items: AttentionItem[];
}> {
  return http.get('/command-center/attention', limit ? { limit } : {});
}

/** GET /command-center/changes — grouped recent domain events. */
export function getRecentChanges(limit?: number): Promise<{
  generatedAt: string;
  changes: RecentChange[];
}> {
  return http.get('/command-center/changes', limit ? { limit } : {});
}

export type {
  AttentionItem,
  AttentionSeverity,
  AttentionState,
  AttentionType,
  CommandCenterSnapshot,
  CommandCenterSection,
  DemandSection,
  FloorSection,
  PredictionsSection,
  RecentChange,
  SectionEnvelope,
  SectionFreshness,
  SupplySection,
} from './command-center-types';