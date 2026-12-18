import { useState } from 'react';
import { Play, Info } from 'lucide-react';
import { REPLAY_WINDOWS } from '../data/mockScenarios';
import { scrnApi } from '../services/scrnApi';
import type { ReplayRun, TypologyCandidate } from '../types/scrn';
import { formatUtcToLocal } from '../utils/scrnLogic';
import { TermTooltip } from './TermTooltip';

interface ReplayEvaluationPageProps {
  candidates: TypologyCandidate[];
  replayRuns: ReplayRun[];
  onReplayCompleted: () => Promise<void>;
}

export function ReplayEvaluationPage({
  candidates,
  replayRuns,
  onReplayCompleted,
}: ReplayEvaluationPageProps) {
  const [baselineId, setBaselineId] = useState<string>(
    candidates.find((c) => c.id === 'CAND-BASE-01')?.id ?? candidates[0]?.id ?? ''
  );
  const [candidateId, setCandidateId] = useState<string>(
    candidates.find((c) => c.id !== baselineId)?.id ?? candidates[0]?.id ?? ''
  );
  const [windowId, setWindowId] = useState<string>(REPLAY_WINDOWS[0].id);
  const [running, setRunning] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [selectedRun, setSelectedRun] = useState('');
  const activeRun = replayRuns.find(run => run.id === selectedRun) ?? replayRuns[0];
  const selectedWindow = REPLAY_WINDOWS.find((w) => w.id === windowId) ?? REPLAY_WINDOWS[0];

  const handleRunReplay = async () => {
    setError(null);
    setRunning(true);
    setProgressPct(25);
    try {
      await new Promise((r) => setTimeout(r, 140));
      setProgressPct(65);
      await scrnApi.startReplay({
        baseline_detector_id: baselineId,
        candidate_detector_id: candidateId,
        window_id: windowId,
      });
      setProgressPct(100);
      setSelectedRun('');
      await onReplayCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Replay failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <p className="text-xs font-mono text-slate-500">
          SIMULATED DATA · <TermTooltip term="shadow mode" /> EVALUATION
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
          Replay & Evaluation
        </h1>
        <p className="mt-1 text-sm text-slate-600 max-w-3xl">
          Compare immutable policy versions on a chronological held-out set at the same investigator review budget. Human dispositions score results but are never used as detection features; replay remains shadow-only.
        </p>
      </div>

      {/* Controls */}
      <section aria-label="Replay configuration" className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="replay-baseline" className="block text-xs font-medium text-slate-700 mb-1">
              Baseline Detector
            </label>
            <select
              id="replay-baseline"
              value={baselineId}
              onChange={(e) => setBaselineId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} · {c.title} ({c.version})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="replay-candidate" className="block text-xs font-medium text-slate-700 mb-1">
              Candidate Detector (Shadow Mode)
            </label>
            <select
              id="replay-candidate"
              value={candidateId}
              onChange={(e) => setCandidateId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} · {c.title} ({c.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="replay-window" className="block text-xs font-medium text-slate-700 mb-1">
              Synthetic Time Window / Fixture
            </label>
            <select
              id="replay-window"
              value={windowId}
              onChange={(e) => setWindowId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {REPLAY_WINDOWS.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-slate-900">{selectedWindow.label}</span>
            <p className="text-slate-600 mt-0.5">{selectedWindow.description}</p>
          </div>
          <div className="font-mono text-slate-500 shrink-0 tabular-nums">
            {selectedWindow.time_range_utc} · {selectedWindow.total_synthetic_events} events
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={handleRunReplay}
            disabled={running}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>{running ? 'Running Deterministic Replay…' : 'Run Shadow Replay'}</span>
          </button>

          {(running || progressPct > 0) && (
            <div className="flex-1 max-w-xs">
              <div className="flex justify-between text-xs font-mono text-slate-600 mb-1">
                <span>{running ? 'Evaluating fixture window…' : 'Replay complete (Shadow Mode)'}</span>
                <span className="tabular-nums">{progressPct}%</span>
              </div>
              <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-700 transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {error && (
          <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2.5">
            {error}
          </div>
        )}
      </section>

      {/* Comparison Results */}
      {replayRuns.length > 1 && <label>Saved comparison <select value={activeRun.id} onChange={e => setSelectedRun(e.target.value)}>
        {replayRuns.map(run => <option key={run.id} value={run.id}>{run.ran_at} · {run.candidate_detector_id}</option>)}
      </select></label>}
      {activeRun ? (
        <section aria-label="Replay comparison results" className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Computed Fixture Comparison · {activeRun.id}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                {activeRun.status} · Executed {formatUtcToLocal(activeRun.ran_at).localLabel} (
                {formatUtcToLocal(activeRun.ran_at).tzLabel})
              </p>
            </div>
            <span className="text-xs font-mono text-amber-700 font-medium">
              COMPUTED FROM SYNTHETIC FIXTURES
            </span>
          </div>

          <div className="overflow-x-auto">
            <ul className="px-4 py-2 text-sm">{activeRun.notes.map(note => <li key={note}>{note}</li>)}</ul>
              <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-6">Metric (Computed from Scenario Fixtures)</th>
                  <th className="py-3 px-4 text-right font-mono">
                    Baseline ({activeRun.baseline_detector_id})
                  </th>
                  <th className="py-3 px-6 text-right font-mono text-blue-800">
                    Candidate ({activeRun.candidate_detector_id})
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                <tr>
                  <td className="py-3 px-6 text-slate-800">Scenario Cases Surfaced</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {activeRun.baseline_metrics.scenario_cases_surfaced}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {activeRun.candidate_metrics.scenario_cases_surfaced}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-6 text-slate-800">False Alerts in Benign Scenarios</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">
                    {activeRun.baseline_metrics.false_alerts_benign}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-emerald-700">
                    {activeRun.candidate_metrics.false_alerts_benign}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-6 text-slate-800">Resulting Investigator Queue Size</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {activeRun.baseline_metrics.queue_size}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {activeRun.candidate_metrics.queue_size}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-6 text-slate-800">
                    Mean Event-to-Case Latency (Synthetic Fixtures)
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {activeRun.baseline_metrics.event_to_case_latency_minutes !== null
                      ? `${activeRun.baseline_metrics.event_to_case_latency_minutes} min`
                      : 'N/A (no scam case)'}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {activeRun.candidate_metrics.event_to_case_latency_minutes !== null
                      ? `${activeRun.candidate_metrics.event_to_case_latency_minutes} min`
                      : 'N/A (no scam case)'}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-6 text-slate-800">Evidence-Reference Completeness</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {activeRun.baseline_metrics.evidence_reference_completeness_pct}%
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {activeRun.candidate_metrics.evidence_reference_completeness_pct}%
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
          Select a baseline, candidate, and synthetic window above, then click <strong>Run Shadow Replay</strong> to compute fixture metrics.
        </div>
      )}

      {activeRun?.temporal_comparison && (
        <section aria-label="Held-out temporal policy comparison" className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Held-Out Temporal Comparison</h2>
              <p className="text-xs text-slate-600 mt-1">
                Oldest {activeRun.temporal_comparison.train_case_ids.length} cases form the development period; newest {activeRun.temporal_comparison.holdout_case_ids.length} cases are held out from policy editing.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-600">
              {activeRun.temporal_comparison.gate.passed ? 'GATE PASSED' : 'PROMOTION BLOCKED'}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Train cutoff: {activeRun.temporal_comparison.train_end_utc ?? 'Unavailable'} · Holdout begins: {activeRun.temporal_comparison.holdout_start_utc ?? 'Unavailable'} · Review budget: {activeRun.temporal_comparison.review_budget} case(s) for both policies
          </p>
          <p className="text-xs text-slate-600 font-mono">
            Held-out case IDs: {activeRun.temporal_comparison.holdout_case_ids.join(', ') || 'None'}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2 pr-4">Held-out metric</th>
                  <th className="py-2 px-4 text-right">Baseline ({activeRun.baseline_version ?? 'legacy'})</th>
                  <th className="py-2 pl-4 text-right">Candidate ({activeRun.candidate_version ?? 'legacy'})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-2 pr-4">Cases selected at fixed budget</td>
                  <td className="py-2 px-4 text-right tabular-nums">{activeRun.temporal_comparison.baseline.selected_case_ids.length}</td>
                  <td className="py-2 pl-4 text-right tabular-nums">{activeRun.temporal_comparison.candidate.selected_case_ids.length}</td>
                </tr>
                <tr>
                  <td className="py-2 pr-4">Confirmed / escalated yield</td>
                  <td className="py-2 px-4 text-right tabular-nums">{activeRun.temporal_comparison.baseline.positive_yield} ({activeRun.temporal_comparison.baseline.positive_yield_pct}%)</td>
                  <td className="py-2 pl-4 text-right tabular-nums">{activeRun.temporal_comparison.candidate.positive_yield} ({activeRun.temporal_comparison.candidate.positive_yield_pct}%)</td>
                </tr>
                <tr>
                  <td className="py-2 pr-4">Dismissed cases (false alerts)</td>
                  <td className="py-2 px-4 text-right tabular-nums">{activeRun.temporal_comparison.baseline.false_alerts}</td>
                  <td className="py-2 pl-4 text-right tabular-nums">{activeRun.temporal_comparison.candidate.false_alerts}</td>
                </tr>
                <tr>
                  <td className="py-2 pr-4">Missed confirmed / escalated cases</td>
                  <td className="py-2 px-4 text-right font-mono">{activeRun.temporal_comparison.baseline.missed_positive_case_ids.join(', ') || 'None'}</td>
                  <td className="py-2 pl-4 text-right font-mono">{activeRun.temporal_comparison.candidate.missed_positive_case_ids.join(', ') || 'None'}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded border border-slate-200 p-3">
              <strong className="text-slate-800">Label coverage:</strong> {activeRun.temporal_comparison.labelled_cases}/{activeRun.temporal_comparison.holdout_case_ids.length} ({activeRun.temporal_comparison.label_coverage_pct}%) · minimum {activeRun.temporal_comparison.gate.minimum_label_coverage_pct}%
            </div>
            <div className="rounded border border-slate-200 p-3">
              <strong className="text-slate-800">Gained cases:</strong> {activeRun.temporal_comparison.gained_case_ids.join(', ') || 'None'}
            </div>
            <div className="rounded border border-slate-200 p-3 sm:col-span-2">
              <strong className="text-slate-800">Regression cases:</strong> {activeRun.temporal_comparison.regression_case_ids.join(', ') || 'None'}
            </div>
          </div>
          {activeRun.temporal_comparison.gate.reasons.length > 0 && (
            <div role="alert" className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <strong>Approval blocked:</strong>
              <ul className="mt-1 list-disc list-inside">
                {activeRun.temporal_comparison.gate.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            </div>
          )}
          <p className="text-xs text-slate-500">
            Evaluation labels come only from the latest human case disposition. Unlabelled cases remain in the fixed-budget queue, count against coverage, and are not treated as negatives. Historical replay policy/version snapshots are retained when candidates are edited, approved, or rolled back.
          </p>
        </section>
      )}

      {/* Methodology & Caveat Panel */}
      <section
        aria-label="Methodology and caveats"
        className="bg-slate-100 border border-slate-200 rounded-lg p-5 text-xs text-slate-700 space-y-2"
      >
        <div className="flex items-center gap-2 font-semibold text-slate-900">
          <Info className="h-4 w-4 text-slate-600" aria-hidden="true" />
          <span>Methodology & Limitations Caveat</span>
        </div>
        <p className="leading-relaxed">
          Structured conditions execute together. Free-text exclusions and evidence requirements are analyst review notes. All replay comparisons above are computed deterministically from a small set of synthetic
          scenario fixtures. These numbers are scenario-specific illustrations for workflow
          evaluation and are <strong>not</strong> evidence of real-bank precision, recall, fraud
          accuracy, or money recovered/saved. Shadow Mode replay performs zero live enforcement.
        </p>
      </section>
    </div>
  );
}

