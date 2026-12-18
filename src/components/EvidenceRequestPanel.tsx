import { useState } from 'react';
import type { Case, EvidenceRequestActionInput, EvidenceRequestActionKind } from '../types/scrn';
import { buildEvidenceRequestRecommendations, formatUtcToLocal } from '../utils/scrnLogic';

interface EvidenceRequestPanelProps {
  caseItem: Case;
  onRecordAction: (input: EvidenceRequestActionInput) => Promise<void>;
}

const REQUEST_ACTIONS: EvidenceRequestActionKind[] = ['Choose', 'Defer', 'Reject'];

export function EvidenceRequestPanel({ caseItem, onRecordAction }: EvidenceRequestPanelProps) {
  const [actor, setActor] = useState('Demo Analyst');
  const [rationales, setRationales] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const recommendations = buildEvidenceRequestRecommendations(caseItem);
  const actionHistory = [...(caseItem.evidence_request_actions ?? [])]
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const recordAction = async (recommendationId: string, action: EvidenceRequestActionKind) => {
    const recommendation = recommendations.find((item) => item.id === recommendationId);
    if (!recommendation) return;

    const rationale = (rationales[recommendationId] ?? '').trim();
    if (rationale.length < 8) {
      setError('Enter a rationale between 8 and 2,000 characters before recording this decision.');
      setNotice(null);
      return;
    }
    if (actor.trim().length < 3 || actor.trim().length > 80) {
      setError('Enter an analyst label between 3 and 80 characters.');
      setNotice(null);
      return;
    }

    const key = recommendationId + ':' + action;
    setSavingKey(key);
    setError(null);
    setNotice(null);
    try {
      await onRecordAction({
        case_id: caseItem.id,
        recommendation_id: recommendationId,
        action,
        rationale,
        actor,
      });
      setRationales((current) => ({ ...current, [recommendationId]: '' }));
      setNotice(`${action} recorded in the case activity log. No external request was sent.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record the evidence-request decision.');
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <section aria-label="Next evidence request workflow" className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <p className="text-xs font-mono font-semibold text-blue-700">RANKED OPTIONS · HUMAN REVIEW ONLY</p>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">Next Evidence Request</h2>
          <p className="mt-1 text-sm text-slate-600">
            Suggestions are matched to explicit gaps in this case trail. They are planning options, not requests or legal-authority determinations.
          </p>
        </div>
        <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded px-3 py-2">
          Deterministic catalog · No AI scoring
        </div>
      </div>

      <div className="max-w-sm space-y-1">
        <label htmlFor="evidence-request-actor" className="block text-xs font-medium text-slate-700">
          Analyst label for the activity log
        </label>
        <input
          id="evidence-request-actor"
          value={actor}
          maxLength={80}
          onChange={(event) => setActor(event.target.value)}
          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-900"
        />
        <p className="text-xs text-slate-500">This is a user-entered demo label, not an authenticated identity.</p>
      </div>

      {recommendations.length === 0 ? (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
          No current catalog rule matched an explicit missing-evidence gap. This does not mean all relevant evidence is available.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {recommendations.map((recommendation) => (
            <article key={recommendation.id} className="border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-mono text-blue-700">RANK #{recommendation.rank}</p>
                  <h3 className="mt-1 text-sm font-semibold text-slate-900">{recommendation.missing_field}</h3>
                </div>
                <span className="shrink-0 text-xs font-mono text-slate-500">{recommendation.catalog_id}</span>
              </div>

              <p className="text-xs text-slate-700">
                <strong>Likely provider:</strong> {recommendation.provider}
              </p>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded bg-slate-50 p-3">
                  <dt className="font-semibold text-slate-700">Expected delay</dt>
                  <dd className="mt-1 text-slate-600">{recommendation.expected_delay}</dd>
                </div>
                <div className="rounded bg-slate-50 p-3">
                  <dt className="font-semibold text-slate-700">Estimated cost / effort</dt>
                  <dd className="mt-1 text-slate-600">{recommendation.estimated_cost}</dd>
                </div>
              </dl>

              <div className="space-y-2 text-xs">
                <p className="text-slate-700"><strong>Uncertainty:</strong> {recommendation.uncertainty}</p>
                <p className="text-slate-700"><strong>Why suggested:</strong> {recommendation.rationale}</p>
                <p className="text-slate-700"><strong>Potential review effect:</strong> {recommendation.potential_decision_effect}</p>
                <div>
                  <p className="font-semibold text-slate-700">Assumptions to verify</p>
                  <ul className="mt-1 list-disc pl-5 space-y-1 text-slate-600">
                    {recommendation.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}
                  </ul>
                </div>
                <p className="font-mono text-slate-500">
                  Case context: {recommendation.evidence_context_ids.length > 0
                    ? recommendation.evidence_context_ids.join(', ')
                    : 'No explicit evidence ID; based on case event types'}
                </p>
              </div>

              <div className="border-t border-slate-200 pt-3 space-y-2">
                <label htmlFor={`evidence-request-rationale-${recommendation.catalog_id}`} className="block text-xs font-medium text-slate-700">
                  Required rationale for this decision
                </label>
                <textarea
                  id={`evidence-request-rationale-${recommendation.catalog_id}`}
                  rows={2}
                  maxLength={2000}
                  value={rationales[recommendation.id] ?? ''}
                  onChange={(event) => setRationales((current) => ({
                    ...current,
                    [recommendation.id]: event.target.value,
                  }))}
                  placeholder="Explain why this option should be chosen, deferred, or rejected..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-900 placeholder:text-slate-400"
                />
                <div className="flex flex-wrap gap-2">
                  {REQUEST_ACTIONS.map((action) => {
                    const key = recommendation.id + ':' + action;
                    return (
                      <button
                        key={action}
                        type="button"
                        disabled={savingKey !== null}
                        onClick={() => recordAction(recommendation.id, action)}
                        className={`px-3 py-2 text-xs font-semibold rounded-md border transition-colors disabled:opacity-50 ${
                          action === 'Choose'
                            ? 'text-white bg-slate-900 border-slate-900 hover:bg-slate-800'
                            : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {savingKey === key ? 'Saving…' : action}
                      </button>
                    );
                  })}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {(error || notice) && (
        <div role={error ? 'alert' : 'status'} className={`rounded-md border p-3 text-xs ${
          error ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
        }`}>
          {error ?? notice}
        </div>
      )}

      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Evidence-request action log ({actionHistory.length})</h3>
          <p className="text-xs text-slate-500 mt-0.5">Each choice is appended with its actor, timestamp, and rationale.</p>
        </div>
        {actionHistory.length === 0 ? (
          <p className="text-xs text-slate-500">No evidence-request decisions recorded for this case.</p>
        ) : (
          <ol className="space-y-2">
            {actionHistory.map((item) => {
              const timestamp = formatUtcToLocal(item.created_at);
              return (
                <li key={item.id} className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <strong className="text-slate-900">{item.action}: {item.missing_field}</strong>
                    <time dateTime={item.created_at} className="font-mono text-slate-500">{timestamp.localLabel}</time>
                  </div>
                  <p className="text-xs text-slate-700">{item.rationale}</p>
                  <p className="text-xs text-slate-500">{item.actor} · {item.provider} · {item.id}</p>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <p className="text-xs text-slate-500 border-t border-slate-200 pt-3">
        Delay and effort ranges are provisional estimates, not measured service levels. Recording Choose, Defer, or Reject only updates this prototype’s case and activity records. No email, partner message, API request, or external evidence request is sent.
      </p>
    </section>
  );
}
