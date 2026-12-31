import { describe, expect, it } from 'vitest';
import {
  detectIntent,
  detectDestructiveRequest,
  composeResponse,
  listCapabilities,
} from '../src/services/copilot.service.js';
import { COPILOT_TOOLS, toolsForIntent } from '../src/services/copilot-tools.service.js';
import {
  COPILOT_INTENTS,
  DESTRUCTIVE_PATTERNS,
  COPILOT_MESSAGE_MAX,
  copilotQuerySchema,
} from '../src/validators/copilot.validators.js';
import type { ToolResult } from '../src/services/copilot-tools.service.js';

/**
 * RESTAURANT OPERATIONS COPILOT — unit tests (Novelty 7).
 *
 * These cover the pure layers only: intent detection, the read-only refusal
 * vocabulary, the fact-assembly invariant and the request contract. No
 * database, no network — the same determinism the copilot itself promises.
 */

describe('intent detection routes each question to a real capability', () => {
  it('classifies kitchen questions', () => {
    expect(detectIntent('How busy is the kitchen right now?').intent).toBe('KITCHEN_LOAD');
    expect(detectIntent('any orders stuck in prep?').intent).toBe('KITCHEN_LOAD');
  });

  it('classifies pressure, flow, tables, orders and demand', () => {
    expect(detectIntent('show queue pressure').intent).toBe('QUEUE_PRESSURE');
    expect(detectIntent('which orders are delayed?').intent).toBe('ORDER_FLOW');
    expect(detectIntent('which tables are free?').intent).toBe('TABLE_STATUS');
    expect(detectIntent('how many orders are active?').intent).toBe('ORDER_STATUS');
    expect(detectIntent('what are the best sellers right now?').intent).toBe('MENU_DEMAND');
    expect(detectIntent('which tables can seat a party of 4?').intent).toBe('TABLE_ALLOCATION');
    expect(detectIntent('summarize current operations').intent).toBe('DIGITAL_TWIN');
  });

  it('routes inventory questions to the inventory capability — the one that answers its own boundary', () => {
    const result = detectIntent('which ingredients are running low?');
    expect(result.intent).toBe('INVENTORY');
    expect(COPILOT_TOOLS.INVENTORY.intent).toBe('INVENTORY');
  });

  it('falls back to a cross-domain summary and explains why', () => {
    const result = detectIntent('hello there');
    expect(result.intent).toBe('GENERAL_OPERATION');
    expect(result.matchedBy).toContain('no rule matched');
  });

  it('never returns an intent outside the declared vocabulary', () => {
    const samples = ['kitchen', 'pressure', 'tables', 'zzz unclassifiable', 'delayed orders'];
    for (const sample of samples) {
      expect(COPILOT_INTENTS).toContain(detectIntent(sample).intent);
    }
  });

  it('every intent has exactly one tool wired to it', () => {
    for (const intent of COPILOT_INTENTS) {
      const tools = toolsForIntent(intent);
      expect(tools).toHaveLength(1);
      expect(tools[0]!.intent).toBe(intent);
    }
    expect(Object.keys(COPILOT_TOOLS).sort()).toEqual([...COPILOT_INTENTS].sort());
  });
});

describe('the copilot refuses mutating requests instead of acting on them', () => {
  it.each([
    ['delete order ORD1001', 'delete records'],
    ['cancel this order please', 'cancel or refund an order'],
    ['change the price of Chicken Biriyani', 'change a menu price'],
    ['reorder tomatoes', 'place a purchase'],
    ['make me an admin', 'change a role'],
    ['assign table 4 to this party', 'assign or clear a table'],
    ['mark order ORD9 as paid', 'alter a payment state'],
  ])('refuses %s', (message, expectedAction) => {
    const refusal = detectDestructiveRequest(message);
    expect(refusal).not.toBeNull();
    expect(refusal!.success).toBe(false);
    expect(refusal!.refusedAction).toBe(expectedAction);
    // The refusal must point at the normal authorized path, not just say no.
    expect(refusal!.response).toMatch(/read-only|PUT \/tables|POST \/orders/);
    expect(refusal!.suggestions.length).toBeGreaterThan(0);
  });

  it('lets read-only questions through', () => {
    for (const message of ['which orders are delayed?', 'how busy is the kitchen?']) {
      expect(detectDestructiveRequest(message)).toBeNull();
    }
  });

  it('declares every refusal pattern in capabilities so the UI can warn up front', () => {
    const capabilities = listCapabilities();
    expect(capabilities.readOnly).toBe(true);
    expect(capabilities.refusals).toHaveLength(DESTRUCTIVE_PATTERNS.length);
    expect(capabilities.intents).toEqual([...COPILOT_INTENTS]);
  });
});

describe('answers are assembled strictly from tool facts', () => {
  const facts = ['5 of 10 tables are occupied.', '4 tables are available (16 seats).'];

  function result(overrides: Partial<ToolResult> = {}): ToolResult {
    return {
      tool: 'getTableStatus',
      unavailable: false,
      data: { occupiedTables: 5, availableTables: 4 },
      facts: [...facts],
      ...overrides,
    };
  }

  it('echoes the tool facts as evidence and uses them as the answer', () => {
    const answer = composeResponse({
      intent: 'TABLE_STATUS',
      matchedBy: 'tables',
      results: [result()],
    });
    expect(answer.toolsUsed).toEqual(['getTableStatus']);
    expect(answer.evidence).toEqual(facts);
    expect(answer.response).toContain(facts[0]!);
    expect(answer.response).toContain(facts[1]!);
    expect(answer.degraded).toBe(false);
    expect(answer.unavailableTools).toEqual([]);
    const toolData = answer.data.getTableStatus as { occupiedTables: number; availableTables: number };
    expect(toolData.occupiedTables).toBe(5);
    expect(toolData.availableTables).toBe(4);
  });

  it('flags a failed source as degraded rather than filling the gap with a guess', () => {
    const answer = composeResponse({
      intent: 'KITCHEN_LOAD',
      matchedBy: 'kitchen',
      results: [result({ unavailable: true, facts: ['The getKitchenLoad data source could not be read.'], data: { reason: 'connection refused' } })],
    });
    expect(answer.degraded).toBe(true);
    expect(answer.unavailableTools).toEqual(['getTableStatus']);
    expect(answer.response).toContain('incomplete rather than estimated');
    expect(answer.response).not.toContain('undefined');
    expect(answer.response).not.toContain('NaN');
  });

  it('never invents a headline when a tool returned nothing', () => {
    const answer = composeResponse({
      intent: 'GENERAL_OPERATION',
      matchedBy: 'default',
      results: [result({ facts: [], data: {} })],
    });
    expect(answer.response).toBe('No data was returned for this question.');
  });

  it('offers follow-up questions from the requested intent vocabulary', () => {
    const answer = composeResponse({
      intent: 'QUEUE_PRESSURE',
      matchedBy: 'pressure',
      results: [result()],
    });
    expect(answer.suggestions.length).toBeGreaterThan(0);
  });
});

describe('the request contract is deliberately narrow', () => {
  it('accepts a normal question and trims it', () => {
    const parsed = copilotQuerySchema.safeParse({ message: '  how busy is the kitchen?  ' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.message).toBe('how busy is the kitchen?');
  });

  it('rejects empty, too-short and over-long messages', () => {
    expect(copilotQuerySchema.safeParse({ message: 'hi' }).success).toBe(false);
    expect(copilotQuerySchema.safeParse({ message: '   ' }).success).toBe(false);
    expect(
      copilotQuerySchema.safeParse({ message: 'x'.repeat(COPILOT_MESSAGE_MAX + 1) }).success,
    ).toBe(false);
    expect(copilotQuerySchema.safeParse({}).success).toBe(false);
  });
});