import { http } from './client';
import type { MenuItem } from './types';

export function listMenu(): Promise<MenuItem[]> {
  return http.get<MenuItem[]>('/menu');
}

export interface MenuItemInput {
  name: string;
  category: string;
  price: number;
  available?: boolean;
}

/** POST /menu — ADMIN only. id is omitted: the server assigns it. */
export function createMenu(item: MenuItemInput): Promise<MenuItem> {
  return http.post<MenuItem>('/menu', item);
}

export type MenuPatch = Partial<Pick<MenuItem, 'name' | 'category' | 'price' | 'available'>>;

/** PUT /menu/:id — ADMIN only. */
export function updateMenu(id: number, patch: MenuPatch): Promise<MenuItem> {
  return http.put<MenuItem>(`/menu/${id}`, patch);
}

export function deleteMenu(id: number): Promise<{ success: boolean }> {
  return http.del<{ success: boolean }>(`/menu/${id}`);
}
