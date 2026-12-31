import { listDistinctCategories } from '../repositories/menu.repository.js';

/**
 * Categories are derived, not stored: Java's FoodItem.category is free text
 * and there is no Category entity or CRUD in the source application.
 * Node exposes a read-only distinct-name listing (no create/rename/delete).
 */
export function listCategories(): Promise<string[]> {
  return listDistinctCategories();
}
