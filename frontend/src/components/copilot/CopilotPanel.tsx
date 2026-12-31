import { useEffect, useState, useSyncExternalStore } from 'react';
import { errorMessage } from '../../api/client';
import { askCopilot, getCopilotCapabilities } from '../../api/copilot';
import type { CopilotCapabilities, CopilotResult } from '../../api/copilot-types';
import { connectivity } from '../../offline/connectivity';
import { Button } from '../ui/Button';

/**
 * RESTAURANT OPERATIONS COPILOT (Novelty 7).
 *
 * A question/answer surface over the same services this dashboard renders —
 * no LLM, no invented numbers. Every turn keeps its own state so one failed
 * question never blanks earlier answers, and the refusal card renders
 * `success:false` as what it is: the copilot declining a mutating request and
 * naming the authorized path that performs it.
 *
 * Quick actions are only offered while a live connection exists: the copilot
 * reads current data, so offline it would have nothing truthful to say — and
 * unlike GETs there is no cache to fall back to.
 */

const QUICK_ACTIONS = [
  'How busy is the kitchen?',
  'Which orders are delayed?',
  'Show queue pressure',
  'Which tables are free?',
  'What are the best sellers?',
  'Which items are running low?',
];

interface Turn {
  id: number;
  question: string;
  result: CopilotResult | null;
  error: string | null;
  pending: boolean;
}

export function CopilotPanel() {
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [capabilities, setCapabilities] = useState<CopilotCapabilities | null>(null);
  const connectivitySnapshot = useSyncExternalStore(connectivity.subscribe, connectivity.getSnapshot, connectivity.getSnapshot);
  const offline = connectivitySnapshot.mode === 'OFFLINE';

  useEffect(() => {
    let cancelled = false;
    getCopilotCapabilities()
      .then((value) => {
        if (!cancelled) setCapabilities(value);
      })
      .catch(() => {
        // Capabilities are decorative; the panel works without them.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const ask = async (message: string) => {
    const trimmed = message.trim();
    if (trimmed.length < 3) return;
    const id = Date.now();
    setTurns((current) => [{ id, question: trimmed, result: null, error: null, pending: true }, ...current]);
    setQuestion('');
    try {
      const result = await askCopilot(trimmed);
      setTurns((current) => current.map((turn) => (turn.id === id ? { ...turn, result, pending: false } : turn)));
    } catch (err) {
      setTurns((current) =>
        current.map((turn) => (turn.id === id ? { ...turn, error: errorMessage(err), pending: false } : turn)),
      );
    }
  };

  return (
    <div className="copilot">
      <form
        className="copilot__ask"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(question);
        }}
      >
        <label className="sr-only" htmlFor="copilot-question">
          Ask the operations copilot
        </label>
        <input
          id="copilot-question"
          className="copilot__input"
          type="text"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={offline ? 'The copilot needs a live connection' : 'Ask about the kitchen, tables, orders, demand…'}
          maxLength={500}
          disabled={offline}
        />
        <Button type="submit" variant="primary" disabled={offline || question.trim().length < 3}>
          Ask
        </Button>
      </form>

      <div className="copilot__quick" aria-label="Suggested questions">
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action}
            type="button"
            className="copilot__chip"
            disabled={offline}
            onClick={() => void ask(action)}
          >
            {action}
          </button>
        ))}
      </div>

      {offline && (
        <p className="copilot__offline" role="status">
          Offline — the copilot reads live operational data and has no cached answers, so asking is paused. Cached
          views elsewhere in the app keep working.
        </p>
      )}

      <div className="copilot__turns" aria-live="polite">
        {turns.map((turn) => (
          <article key={turn.id} className="copilot__turn">
            <h4 className="copilot__question">{turn.question}</h4>

            {turn.pending && <p className="copilot__pending">Reading live services…</p>}

            {turn.error !== null && (
              <div className="copilot__error" role="alert">
                <p>{turn.error}</p>
                <Button size="sm" variant="secondary" onClick={() => void ask(turn.question)}>
                  Retry
                </Button>
              </div>
            )}

            {turn.result !== null &&
              (turn.result.success ? (
                <AnswerCard result={turn.result} onPick={(picked) => void ask(picked)} />
              ) : (
                <RefusalCard result={turn.result} onPick={(picked) => void ask(picked)} />
              ))}
          </article>
        ))}
      </div>

      {capabilities && (
        <details className="copilot__capabilities">
          <summary>
            What this copilot can answer ({capabilities.intents.length} intents, read-only)
          </summary>
          <ul>
            {capabilities.tools.map((tool) => (
              <li key={tool.name}>
                <code>{tool.intent}</code> — {tool.description}
              </li>
            ))}
          </ul>
          <p>It refuses: {capabilities.refusals.join('; ')}.</p>
        </details>
      )}
    </div>
  );
}

function AnswerCard({
  result,
  onPick,
}: {
  result: Extract<CopilotResult, { success: true }>;
  onPick: (question: string) => void;
}) {
  return (
    <div className="copilot__answer">
      {result.degraded && (
        <p className="copilot__degraded" role="status">
          Incomplete: {result.unavailableTools.join(', ')} could not be read. The answer below is stated as observed,
          never estimated.
        </p>
      )}
      <p className="copilot__response">{result.response}</p>
      <div className="copilot__meta">
        <span className="copilot__intent" title={`Matched by: ${result.intentMatchedBy}`}>
          {result.intent.replace(/_/g, ' ').toLowerCase()}
        </span>
        {result.toolsUsed.map((tool) => (
          <span key={tool} className="copilot__tool">
            {tool}
          </span>
        ))}
      </div>
      <details className="copilot__evidence">
        <summary>Evidence ({result.evidence.length} fact{result.evidence.length === 1 ? '' : 's'})</summary>
        <ul>
          {result.evidence.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      </details>
      {result.suggestions.length > 0 && (
        <div className="copilot__followups" aria-label="Follow-up questions">
          {result.suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="copilot__chip copilot__chip--followup"
              onClick={() => onPick(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RefusalCard({
  result,
  onPick,
}: {
  result: Extract<CopilotResult, { success: false }>;
  onPick: (question: string) => void;
}) {
  return (
    <div className="copilot__refusal" role="note">
      <p className="copilot__refusal-label">Refused — {result.refusedAction}</p>
      <p className="copilot__response">{result.response}</p>
      {result.suggestions.length > 0 && (
        <div className="copilot__followups" aria-label="Try instead">
          {result.suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="copilot__chip copilot__chip--followup"
              onClick={() => onPick(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}