import { z } from 'zod';

/**
 * COPILOT REQUEST CONTRACT (Novelty 7).
 *
 * Deliberately narrow: one string, one length bound, nothing else. A copilot
 * that accepted arbitrary structured input would be an unauthenticated RPC
 * surface wearing a natural-language hat.
 */

export const COPILOT_MESSAGE_MIN = 3;
export const COPILOT_MESSAGE_MAX = 500;

export const copilotQuerySchema = z.object({
  message: z
    .string()
    .trim()
    .min(COPILOT_MESSAGE_MIN, `message must be at least ${COPILOT_MESSAGE_MIN} characters`)
    .max(COPILOT_MESSAGE_MAX, `message must be at most ${COPILOT_MESSAGE_MAX} characters`),
});

export type CopilotQuery = z.infer<typeof copilotQuerySchema>;

/**
 * Intents the copilot can actually answer from data this system has.
 *
 * INVENTORY is intentionally present and intentionally NOT_SUPPORTED: the
 * honest behaviour for "which items are running low?" is to say the inventory
 * subsystem does not exist, not to answer from menu availability.
 */
export const COPILOT_INTENTS = [
  'TABLE_STATUS',
  'ORDER_STATUS',
  'ORDER_FLOW',
  'QUEUE_PRESSURE',
  'KITCHEN_LOAD',
  'MENU_DEMAND',
  'INVENTORY',
  'TABLE_ALLOCATION',
  'DIGITAL_TWIN',
  'GENERAL_OPERATION',
] as const;

export type CopilotIntent = (typeof COPILOT_INTENTS)[number];

/**
 * Actions a copilot request may never trigger.
 *
 * The copilot is READ-ONLY. This list exists so the refusal path is explicit
 * and testable rather than an emergent property of "we only wrote GET tools".
 */
export const DESTRUCTIVE_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /\b(delete|remove|drop|purge|wipe)\b/i, label: 'delete records' },
  { pattern: /\b(cancel|refund|void|charge)\b/i, label: 'cancel or refund an order' },
  { pattern: /\b(set|change|update|modify)\s+(the\s+)?(price|menu)\b/i, label: 'change a menu price' },
  { pattern: /\b(restock|reorder|purchase|buy)\b/i, label: 'place a purchase' },
  { pattern: /\b(make|set|change)\s+(me|someone|user)\s+(an?\s+)?(admin|administrator|role)\b/i, label: 'change a role' },
  { pattern: /\b(assign|move|clear)\s+(the\s+)?table\b/i, label: 'assign or clear a table' },
  { pattern: /\b(mark|flag)\b.*\b(paid|complete)/i, label: 'alter a payment state' },
];

export interface CopilotRequestMeta {
  userId: number;
  role: string;
}