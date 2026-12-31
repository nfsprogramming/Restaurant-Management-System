import { http } from './client';
import type { CopilotCapabilities, CopilotResult } from './copilot-types';

/**
 * Ask the Restaurant Operations Copilot (Novelty 7).
 *
 * POST with a plain question: the backend classifies the intent, runs the one
 * matching tool against live services and answers from its facts. Always a
 * 200 for a well-formed question — `success:false` in the body is a refusal
 * (the question asked for a mutating action), not an error.
 *
 * Needs a live connection: unlike GETs there is no cached answer to serve —
 * the copilot's value is that it reads current operational data.
 */
export function askCopilot(message: string): Promise<CopilotResult> {
  return http.post<CopilotResult>('/copilot', { message });
}

/** Intent vocabulary, tool registry and the refusal list — drives quick actions. */
export function getCopilotCapabilities(): Promise<CopilotCapabilities> {
  return http.get<CopilotCapabilities>('/copilot/capabilities');
}