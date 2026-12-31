import type { RequestHandler } from 'express';
import * as copilotService from '../services/copilot.service.js';
import type { CopilotQuery } from '../validators/copilot.validators.js';

/**
 * COPILOT handlers (Novelty 7). Thin, like every controller: intent detection,
 * tool dispatch and answer assembly all live in copilot.service.ts and
 * copilot-tools.service.ts.
 */

/**
 * POST /api/v1/copilot — ask an operational question.
 *
 * Always 200 on a well-formed question. A refused mutating request is a valid
 * ANSWER (success:false + explanation), not an error, because "I will not do
 * that, here is why" is the correct response to the question asked.
 */
export const askCopilotHandler: RequestHandler = async (req, res, next) => {
  try {
    const { message } = req.body as CopilotQuery;
    const result = await copilotService.ask(message);

    if (result.refusal) {
      res.json(result.refusal);
      return;
    }

    res.json(result.answer);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/v1/copilot/capabilities — what this copilot can answer, and the
 * actions it will refuse. Lets the UI build quick actions from the real
 * vocabulary instead of hard-coded strings that may stop matching.
 */
export const copilotCapabilitiesHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(copilotService.listCapabilities());
  } catch (err) {
    next(err);
  }
};