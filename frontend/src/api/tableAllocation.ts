import { http } from './client';

/**
 * Smart table allocation client (Novelty 4).
 *
 * Mirrors the backend DTOs in backend-node/src/services/table-allocation.service.ts.
 * Everything here is READ-ONLY: the response is a proposal. Assignment stays
 * with POST /orders (transactional claim) and PUT /tables/:n/status.
 */

export type AllocationAvailability = 'AVAILABLE_NOW' | 'OCCUPIED' | 'RESERVED' | 'UNAVAILABLE';

export type ConstraintCode = 'TABLE_EXISTS' | 'CAPACITY_FITS' | 'TABLE_AVAILABLE' | 'NO_ACTIVE_ORDER';

export interface ConstraintResult {
  code: ConstraintCode;
  label: string;
  passed: boolean;
  detail: string;
}

export interface AllocationReason {
  code: string;
  text: string;
}

export interface AllocationCandidate {
  tableNumber: number;
  capacity: number;
  status: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED';
  availability: AllocationAvailability;
  seatsSpare: number | null;
  currentOrder: { orderId: string; status: string } | null;
  constraints: ConstraintResult[];
  reasons: AllocationReason[];
  valid: boolean;
  rankingKey: { seatsSpare: number; tableNumber: number };
}

export interface AllocationSummary {
  partySize: number;
  totalTables: number;
  validCandidates: number;
  capacityRejections: number;
  occupiedOrHeld: number;
  unavailableStatuses: Record<string, number>;
}

export interface AllocationMethod {
  name: string;
  hardConstraints: string[];
  softPreferences: string[];
  ranking: string;
  /** Always null — the engine deliberately emits no opaque score. */
  score: number | null;
  reservationConflictDetection: 'NOT_SUPPORTED';
  notes: string[];
}

export interface AllocationResponse {
  generatedAt: string;
  query: { partySize: number };
  summary: AllocationSummary;
  recommendations: AllocationCandidate[];
  rejected: AllocationCandidate[];
  method: AllocationMethod;
}

/** Ranked candidates for a party, right now. */
export function getTableAllocation(partySize: number): Promise<AllocationResponse> {
  return http.get<AllocationResponse>(`/tables/allocation?partySize=${partySize}`);
}

/** Single-table suitability — powers the Digital Twin table card. */
export function getSingleTableAllocation(
  tableNumber: number,
  partySize: number,
): Promise<AllocationCandidate> {
  return http.get<AllocationCandidate>(
    `/tables/allocation/${tableNumber}?partySize=${partySize}`,
  );
}