import { http } from './client';
import { executeOrQueue } from '../offline/mutation-queue';
import type { RestaurantTable, TableStatus } from './types';

export function listTables(): Promise<RestaurantTable[]> {
  return http.get<RestaurantTable[]>('/tables');
}

/**
 * PUT /tables — offline-capable (Novelty 8).
 *
 * `expectedStatus` is the status the client last SAW; it travels only through
 * the offline queue, where a stale write is reported as a conflict rather than
 * overwriting newer server state.
 */
export function setTableStatus(
  tableNumber: number,
  status: TableStatus,
  expectedStatus?: TableStatus,
): Promise<RestaurantTable> {
  const payload = { tableNumber, status, expectedStatus };
  return executeOrQueue('table.setStatus', payload, () =>
    http.put<RestaurantTable>(`/tables/${tableNumber}/status`, { status }),
  );
}

/** POST /tables — ADMIN only. New tables always start AVAILABLE. Not queued: sync carries no table-create operation, and pretending otherwise would lose the row. */
export function createTable(input: { tableNumber: number; capacity: number }): Promise<RestaurantTable> {
  return http.post<RestaurantTable>('/tables', input);
}

/** PUT /tables/:tableNumber — ADMIN only. Update seat capacity. */
export function updateTable(tableNumber: number, input: { capacity: number }): Promise<RestaurantTable> {
  return http.put<RestaurantTable>(`/tables/${tableNumber}`, input);
}

/** DELETE /tables/:tableNumber — ADMIN only. */
export function deleteTable(tableNumber: number): Promise<{ success: boolean; tableNumber: number }> {
  return http.del<{ success: boolean; tableNumber: number }>(`/tables/${tableNumber}`);
}