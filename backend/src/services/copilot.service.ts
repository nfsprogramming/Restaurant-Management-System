import { logger } from '../config/logger.js';
import {
  COPILOT_TOOLS,
  type CopilotTool,
  type ToolResult,
} from './copilot-tools.service.js';
import {
  COPILOT_INTENTS,
  DESTRUCTIVE_PATTERNS,
  type CopilotIntent,
} from '../validators/copilot.validators.js';

/**
 * RESTAURANT OPERATIONS COPILOT (Novelty 7).
 *
 * DESIGN: DETERMINISTIC FIRST.
 *
 * There is no LLM in this repository, and the copilot is built so that none is
 * required for it to be useful. Intent detection is keyword+phrase matching
 * over a fixed vocabulary; tool execution is a direct call into the services
 * that already own the data; and the answer is assembled from the numbers those
 * services returned.
 *
 *   message → intent → tool → existing service → structured facts → answer
 *
 * WHY THIS MATTERS: a copilot whose accuracy depends on a network call to a
 * third party is worse than useless in a restaurant at 19:30 when the venue
 * wifi drops. Here the same question returns the same answer offline, and the
 * answer is auditable because every sentence traces to a `facts[]` entry.
 *
 * THERE IS NO LLM IN THIS PATH, BY DESIGN. There is no provider config, no
 * narration field and no model selection anywhere in this service: a language
 * model cannot be asked to vouch for a table count it never read, and a
 * response that mixes generated prose with operational numbers invites exactly
 * the hallucination this system's documentation elsewhere refuses to fake.
 * Generated prose may be layered on later — but only as a rewording of
 * `evidence[]`, never as a source of a number.
 */

/** Keyword rules. Order matters: the first matching intent wins. */
const INTENT_RULES: { intent: CopilotIntent; patterns: RegExp[] }[] = [
  {
    // Kitchen beats the generic pressure rules: "the kitchen is busy" is a
    // kitchen question, while bare "busy/congested" falls through to pressure.
    intent: 'KITCHEN_LOAD',
    patterns: [
      /\bkitchen\b/i,
      /\b(prep|preparation|cook|cooking|chef)\b/i,
      /\b(queue|backlog)\b.*\b(food|order|item|ticket)/i,
    ],
  },
  {
    intent: 'QUEUE_PRESSURE',
    patterns: [
      /\b(pressure|pressured|overwhelm|stressed|busy|congestion)\b/i,
      /\bhow\s+(bad|tense|tight)\b/i,
    ],
  },
  {
    intent: 'ORDER_FLOW',
    patterns: [
      /\b(delayed?|late|slow|stalled?|stuck|bottleneck|waiting\s+on|behind)\b/i,
      /\border\s+flow\b/i,
      /\bhow\s+long\b.*\border/i,
    ],
  },
  {
    intent: 'MENU_DEMAND',
    patterns: [
      /\b(popular|trending|favou?rite)\b/i,
      // No trailing \b after "sell": it must also match seller(s)/selling.
      /\b(best|top)[-\s]sell/i,
      /\b(dish|dishes|menu\s+item|food\s+item)s?\b.*\b(sell|sold|demand|popular|trending)/i,
      /\bwhat\s+(is|are)\s+(people|customers?|guests?)\s+(ordering|buying)\b/i,
      /\bdemand\b/i,
    ],
  },
  {
    intent: 'INVENTORY',
    patterns: [
      /\b(inventory|stock|supply|supplies|ingredient|reorder|restock)\b/i,
      /\brunning\s+low\b/i,
      /\bout\s+of\s+stock\b/i,
      /\bwaste|spoiled?|expired?\b/i,
    ],
  },
  {
    intent: 'TABLE_ALLOCATION',
    patterns: [
      /\b(assign|allocation|allocate|which\s+table)\b/i,
      /\bseat\s+(a|the|this|new)\b/i,
      /\bparty\s+of\b/i,
      /\bfit\s+\d+\b/i,
    ],
  },
  {
    intent: 'TABLE_STATUS',
    patterns: [
      /\btables?\b/i,
      /\b(free|available|occupied|seating|seats?|floor)\b/i,
      /\bhow\s+many\s+(tables?|seats?)\b/i,
    ],
  },
  {
    intent: 'ORDER_STATUS',
    patterns: [
      /\borders?\b/i,
      /\b(ticket|pending|active)\s+orders?\b/i,
      /\bhow\s+many\s+orders?\b/i,
    ],
  },
  {
    intent: 'DIGITAL_TWIN',
    patterns: [
      /\b(digital\s+twin|overview|snapshot|summar(y|ise|ize)|status\s+of\s+the\s+restaurant)\b/i,
      /\bwhat'?s\s+happening\b/i,
      /\bhow\s+is\s+(the\s+)?restaurant\b/i,
    ],
  },
];

/**
 * Deterministic intent detection. Returns the matched intent plus which rule
 * fired, so an unexpected classification can be explained rather than guessed.
 */
export function detectIntent(message: string): { intent: CopilotIntent; matchedBy: string } {
  for (const rule of INTENT_RULES) {
    for (const pattern of rule.patterns) {
      const match = pattern.exec(message);
      if (match) {
        return { intent: rule.intent, matchedBy: match[0] };
      }
    }
  }
  return { intent: 'GENERAL_OPERATION', matchedBy: 'no rule matched — defaulting to a cross-domain summary' };
}

export interface CopilotRefusal {
  success: false;
  /** Which capability was asked for but refused. */
  refusedAction: string;
  response: string;
  suggestions: string[];
}

/** Returns a refusal when the message asks for a mutating action. */
export function detectDestructiveRequest(message: string): CopilotRefusal | null {
  for (const { pattern, label } of DESTRUCTIVE_PATTERNS) {
    const match = pattern.exec(message);
    if (match) {
      return {
        success: false,
        refusedAction: label,
        response:
          `I cannot ${label} from a chat message. The copilot is read-only: it reads operational data and explains it, but it never changes records. ` +
          `"${match[0].trim()}" would need the normal authorized screen — order management for order changes, ` +
          `PUT /tables/:n/status or POST /orders for table assignment, the menu screen for prices, and the billing screen for payments. ` +
          `Those paths re-validate authoritatively and log who did it, which a chat message cannot.`,
        suggestions: [
          'Which orders are delayed right now?',
          'Which tables can seat a party right now?',
          'What needs attention?',
        ],
      };
    }
  }
  return null;
}

export interface CopilotResponse {
  success: true;
  intent: CopilotIntent;
  /** Which phrase triggered the intent — makes a wrong guess debuggable. */
  intentMatchedBy: string;
  response: string;
  toolsUsed: string[];
  /** Structured facts the answer was built from. */
  data: Record<string, unknown>;
  /** Per-fact traceability, so an operator can audit any sentence. */
  evidence: string[];
  /** True when at least one source could not be read. */
  degraded: boolean;
  /** Set when a source failed; the answer says so rather than guessing. */
  unavailableTools: string[];
  suggestions: string[];
  generatedAt: string;
}

const SUGGESTIONS: Record<CopilotIntent, string[]> = {
  QUEUE_PRESSURE: ['Why is pressure high?', 'Which orders are delayed?', 'What needs attention?'],
  KITCHEN_LOAD: ['How many items are in the kitchen queue?', 'What is predicted in the next 30 minutes?'],
  ORDER_FLOW: ['Which orders are past their expected duration?', 'What is the current bottleneck?'],
  MENU_DEMAND: ['What are the best sellers right now?', 'Which dishes are listed but not selling?'],
  INVENTORY: ['Which ingredients are under pressure?', 'What inventory data does this system keep?'],
  TABLE_ALLOCATION: ['Which tables can seat a party of 4?', 'How many tables are free?'],
  TABLE_STATUS: ['Which tables are occupied?', 'How many seats are available?'],
  ORDER_STATUS: ['How many orders are active?', 'What is the order status breakdown?'],
  DIGITAL_TWIN: ['What needs attention right now?', 'Summarize current operations.'],
  GENERAL_OPERATION: [
    "What's happening in the kitchen?",
    'Show queue pressure',
    'Which tables need attention?',
    'What dishes are trending?',
    'Check inventory',
  ],
};

/**
 * Assembles the answer strictly from tool facts.
 *
 * No number appears in the response unless it is present in `facts`. This is
 * the invariant that stops the copilot from ever inventing operational data.
 */
export function composeResponse(input: {
  intent: CopilotIntent;
  matchedBy: string;
  results: ToolResult[];
}): Omit<CopilotResponse, 'success' | 'generatedAt'> {
  const { intent, matchedBy, results } = input;
  const facts = results.flatMap((result) => result.facts);
  const unavailable = results.filter((result) => result.unavailable).map((result) => result.tool);
  const data = Object.fromEntries(results.map((result) => [result.tool, result.data]));

  const headline = facts[0] ?? 'No data was returned for this question.';
  const body = facts.slice(1).join(' ');
  const unavailableNote =
    unavailable.length > 0
      ? ` Note: ${unavailable.join(', ')} could not be read, so this answer is incomplete rather than estimated.`
      : '';

  return {
    intent,
    intentMatchedBy: matchedBy,
    response: `${headline}${body ? ` ${body}` : ''}${unavailableNote}`,
    toolsUsed: results.map((result) => result.tool),
    data,
    evidence: facts,
    degraded: unavailable.length > 0,
    unavailableTools: unavailable,
    suggestions: SUGGESTIONS[intent],
  };
}

export interface AskResult {
  refusal?: CopilotRefusal;
  answer?: CopilotResponse;
}

/**
 * POST /copilot — the full deterministic pipeline.
 *
 *   message → destructive check → intent → tool → existing service → facts → answer
 */
export async function ask(message: string): Promise<AskResult> {
  const refusal = detectDestructiveRequest(message);
  if (refusal) {
    logger.info({ refusedAction: refusal.refusedAction }, 'copilot refused a mutating request');
    return { refusal };
  }

  const { intent, matchedBy } = detectIntent(message);
  const tool: CopilotTool = COPILOT_TOOLS[intent];
  const result = await tool.run();
  const composed = composeResponse({ intent, matchedBy, results: [result] });

  return {
    answer: {
      success: true,
      ...composed,
      generatedAt: new Date().toISOString(),
    },
  };
}

/** Exposed for the controller so a caller can discover capability without guessing. */
export function listCapabilities(): {
  intents: CopilotIntent[];
  tools: { name: string; intent: CopilotIntent; description: string }[];
  readOnly: true;
  refusals: string[];
} {
  return {
    intents: [...COPILOT_INTENTS],
    tools: Object.values(COPILOT_TOOLS).map((tool) => ({
      name: tool.name,
      intent: tool.intent,
      description: tool.description,
    })),
    readOnly: true,
    refusals: DESTRUCTIVE_PATTERNS.map((entry) => entry.label),
  };
}