/**
 * COPILOT CONTRACT (Novelty 7) — mirrors backend/src/validators and
 * src/docs/openapi.ts schemas. The union is discriminated on `success`, so a
 * refusal cannot be rendered as an answer by accident.
 */

export type CopilotIntent =
  | 'TABLE_STATUS'
  | 'ORDER_STATUS'
  | 'ORDER_FLOW'
  | 'QUEUE_PRESSURE'
  | 'KITCHEN_LOAD'
  | 'MENU_DEMAND'
  | 'INVENTORY'
  | 'TABLE_ALLOCATION'
  | 'DIGITAL_TWIN'
  | 'GENERAL_OPERATION';

export interface CopilotAnswer {
  success: true;
  intent: CopilotIntent;
  /** The phrase that triggered the intent — shown so a misroute is debuggable. */
  intentMatchedBy: string;
  response: string;
  toolsUsed: string[];
  data: Record<string, unknown>;
  /** Every sentence of `response` traces to one of these facts. */
  evidence: string[];
  /** A data source failed: the answer says incomplete, never estimated. */
  degraded: boolean;
  unavailableTools: string[];
  suggestions: string[];
  generatedAt: string;
}

export interface CopilotRefusal {
  success: false;
  refusedAction: string;
  response: string;
  suggestions: string[];
}

export type CopilotResult = CopilotAnswer | CopilotRefusal;

export interface CopilotCapabilities {
  intents: CopilotIntent[];
  tools: { name: string; intent: CopilotIntent; description: string }[];
  readOnly: boolean;
  refusals: string[];
}