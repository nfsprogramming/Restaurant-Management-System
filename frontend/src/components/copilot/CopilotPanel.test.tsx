import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CopilotPanel } from './CopilotPanel';
import { connectivity } from '../../offline/connectivity';
import type { CopilotAnswer, CopilotRefusal } from '../../api/copilot-types';

vi.mock('../../api/copilot', () => ({
  askCopilot: vi.fn(),
  getCopilotCapabilities: vi.fn(() =>
    Promise.resolve({
      intents: ['KITCHEN_LOAD', 'ORDER_FLOW'],
      tools: [{ name: 'kitchenLoad', intent: 'KITCHEN_LOAD', description: 'Kitchen workload against baseline' }],
      readOnly: true,
      refusals: ['Mutating actions such as creating or changing orders'],
    }),
  ),
}));

import { askCopilot } from '../../api/copilot';

const askMock = vi.mocked(askCopilot);

const answer: CopilotAnswer = {
  success: true,
  intent: 'KITCHEN_LOAD',
  intentMatchedBy: 'kitchen',
  response: 'The kitchen has 6 items in prep against a baseline of 4.',
  toolsUsed: ['kitchenLoad'],
  data: { inPrep: 6 },
  evidence: ['6 items in prep', 'baseline 4 items'],
  degraded: false,
  unavailableTools: [],
  suggestions: ['Which orders are delayed?'],
  generatedAt: '2026-10-04T10:00:00.000Z',
};

const refusal: CopilotRefusal = {
  success: false,
  refusedAction: 'order.setStatus',
  response: 'Changing order state is done through the kitchen board, which is audited.',
  suggestions: ['Open the kitchen board'],
};

describe('CopilotPanel', () => {
  beforeEach(() => {
    askMock.mockReset();
  });

  afterEach(() => {
    // The panel subscribes to the shared connectivity store — return it to
    // online so later tests (and other files) start clean.
    connectivity.setBrowserOffline(false);
    connectivity.setApiUnreachable(false);
  });

  it('answers a quick-action question and exposes its evidence', async () => {
    askMock.mockResolvedValue(answer);
    render(<CopilotPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'How busy is the kitchen?' }));

    expect(await screen.findByText(answer.response)).toBeTruthy();
    expect(askMock).toHaveBeenCalledWith('How busy is the kitchen?');

    // The intent label, the tool chips, and the evidence list.
    expect(screen.getByText('kitchen load')).toBeTruthy();
    expect(screen.getByText('kitchenLoad')).toBeTruthy();
    expect(screen.getByText(/Evidence \(2 facts\)/)).toBeTruthy();
    expect(screen.getByText('6 items in prep')).toBeTruthy();

    // Suggestions become follow-up buttons that ask the same way. The label
    // also exists as a quick action, so target the last match (the follow-up
    // renders after the quick-action row).
    const followups = screen.getAllByRole('button', { name: 'Which orders are delayed?' });
    fireEvent.click(followups[followups.length - 1]!);
    await waitFor(() => expect(askMock).toHaveBeenCalledWith('Which orders are delayed?'));
  });

  it('renders a refusal as a refusal card, not an answer', async () => {
    askMock.mockResolvedValue(refusal);
    render(<CopilotPanel />);

    fireEvent.change(screen.getByLabelText('Ask the operations copilot'), {
      target: { value: 'Mark order 12 as paid' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));

    expect(await screen.findByText(/Refused — order.setStatus/)).toBeTruthy();
    expect(screen.getByText(refusal.response)).toBeTruthy();
    // A refusal must not carry answer furniture.
    expect(screen.queryByText(/Evidence \(/)).toBeNull();
  });

  it('shows the transport error with a retry that re-asks the same question', async () => {
    askMock
      .mockRejectedValueOnce(new Error('Cannot reach the server. Check your connection and try again.'))
      .mockResolvedValueOnce(answer);
    render(<CopilotPanel />);

    fireEvent.change(screen.getByLabelText('Ask the operations copilot'), {
      target: { value: 'How busy is the kitchen?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));

    expect(await screen.findByText(/Cannot reach the server/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(answer.response)).toBeTruthy();
    expect(askMock).toHaveBeenCalledTimes(2);
    expect(askMock).toHaveBeenNthCalledWith(1, 'How busy is the kitchen?');
    expect(askMock).toHaveBeenNthCalledWith(2, 'How busy is the kitchen?');
  });

  it('pauses asking while offline instead of pretending to answer', async () => {
    connectivity.setBrowserOffline(true);
    render(<CopilotPanel />);

    const input = screen.getByLabelText('Ask the operations copilot') as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Ask' })).toHaveProperty('disabled', true);
    expect(screen.getByText(/Offline — the copilot reads live operational data/)).toBeTruthy();
    expect(askMock).not.toHaveBeenCalled();
  });

  it('loads and shows the capability summary', async () => {
    render(<CopilotPanel />);
    expect(await screen.findByText(/What this copilot can answer/)).toBeTruthy();
  });
});
