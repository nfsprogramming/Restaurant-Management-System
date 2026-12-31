import { http } from './client';
import type { ApiEnvelope } from './types';

/** GET /categories — the distinct category strings the backend knows about. */
export async function listCategories(): Promise<string[]> {
  const response = await http.get<ApiEnvelope<string[]>>('/categories');
  return response.data;
}
