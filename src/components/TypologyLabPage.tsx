import { useEffect, useState } from 'react';
import { CheckCircle2, Edit3, Plus, ShieldCheck } from 'lucide-react';
import { scrnApi } from '../services/scrnApi';
import type { Case, TypologyCandidate, TypologyCondition, TypologyStatus } from '../types/scrn';
import { formatUtcToLocal, validateCandidateSubmission } from '../utils/scrnLogic';
import { CandidateStatusLabel } from './StatusText';
import { TermTooltip } from './TermTooltip';

interface TypologyLabPageProps {
  candidates: TypologyCandidate[];
  seedFromCase: Case | null;
  onClearSeedCase: () => void;
  onCandidatesChanged: () => Promise<void>;
}

const CONDITION_FIELDS = [
  { value: 'amount_vs_90d_median', label: 'Transfer vs. 90-day customer median' },
  { value: 'recipient_onward_ratio_30m', label: 'Recipient onward forwarding ratio (30m)' },
  { value: 'downstream_cashout_or_device_link', label: 'Downstream cash-out or shared device link' },
  { value: 'incident_report_delay_hours', label: 'Incident report delay (hours)' },
  { value: 'fanout_branch_count', label: 'Onward fan-out recipient count' },
];

const CONDITION_OPERATORS = ['>=', '<=', '==', 'Present within'];

export function TypologyLabPage({
  candidates,
  seedFromCase,
  onClearSeedCase,
  onCandidatesChanged,
}: TypologyLabPageProps) {
  const [selectedId, setSelectedId] = useState<string>(candidates[1]?.id ?? candidates[0]?.id ?? '');
  const [mode, setMode] = useState<'view' | 'create' | 'edit'>('view');

  // Structured Draft Form State (no arbitrary code allowed)
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [timeWindow, setTimeWindow] = useState('60-minute cross-institution correlation window');
  const [conditions, setConditions] = useState<TypologyCondition[]>([
    { field: 'amount_vs_90d_median', operator: '>=', value: '10x customer baseline' },
    { field: 'recipient_onward_ratio_30m', operator: '>=', value: '70% forwarded' },
  ]);
  const [exclusionsText, setExclusionsText] = useState(
    'Verified healthcare/utility counterparties with tenure > 365 days'
  );
  const [evidenceReqText, setEvidenceReqText] = useState(
    'Observed sender transfer ID\nObserved onward forwarding TXN ID'
  );
  const [draftRationale, setDraftRationale] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Review / Approval Form State
  const [reviewer, setReviewer] = useState('Lead Fraud Reviewer (Demo)');
  const [transitionRationale, setTransitionRationale] = useState('');
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  useEffect(() => {
    if (seedFromCase) {
      setMode('create');
      setTitle(`Pattern Draft from ${seedFromCase.id}: Rapid Onward Trail`);
      setDescription(
        `Structured pattern derived from manual review of ${seedFromCase.id} (${seedFromCase.title}).`
      );
      setTimeWindow('60-minute cross-institution trail window');
      setConditions([
        { field: 'amount_vs_90d_median', operator: '>=', value: '10x customer baseline' },
        { field: 'recipient_onward_ratio_30m', operator: '>=', value: '70% forwarded within 30m' },
        { field: 'downstream_cashout_or_device_link', operator: '==', value: 'Present within 60m' },
      ]);
      setExclusionsText(
        'Verified healthcare/utility counterparties with tenure > 365 days\nShared public/campus NAT IP without device overlap'
      );
      setEvidenceReqText(
        'Observed sender transfer ID\nObserved onward transfer ID\nTimestamped event_time and observed_at pair'
      );
      setDraftRationale(
        `Proposed after reviewing ${seedFromCase.id} to surface rapid multi-hop recipient forwarding while excluding established merchants.`
      );
      setStatusBanner(null);
      setFormError(null);
    }
  }, [seedFromCase]);

  const selectedCandidate =
    candidates.find((c) => c.id === selectedId) ?? candidates[0] ?? null;

  const openCreateForm = () => {
    onClearSeedCase();
    setMode('create');
    setTitle('');
    setDescription('');
    setTimeWindow('60-minute cross-institution correlation window');
    setConditions([
      { field: 'amount_vs_90d_median', operator: '>=', value: '10x customer baseline' },
    ]);
    setExclusionsText('Verified healthcare/utility counterparties with tenure > 365 days');
    setEvidenceReqText('Observed sender transfer ID\nObserved onward forwarding TXN ID');
    setDraftRationale('');
    setFormError(null);
    setStatusBanner(null);
  };

  const openEditForm = (cand: TypologyCandidate) => {
    setMode('edit');
    setTitle(cand.title);
    setDescription(cand.description);
    setTimeWindow(cand.time_window);
    setConditions([...cand.conditions]);
    setExclusionsText(cand.exclusions.join('\n'));
    setEvidenceReqText(cand.evidence_requirements.join('\n'));
    setDraftRationale(cand.rationale);
    setFormError(null);
    setStatusBanner(null);
  };

  const handleAddCondition = () => {
    setConditions([
      ...conditions,
      { field: 'fanout_branch_count', operator: '>=', value: '2 onward recipients' },
    ]);
  };

  const handleRemoveCondition = (idx: number) => {
    setConditions(conditions.filter((_, i) => i !== idx));
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const exclusions = exclusionsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const evidenceReqs = evidenceReqText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    if (title.trim().length < 5) {
      setFormError('Title must be at least 5 characters.');
      return;
    }
    if (conditions.length === 0) {
      setFormError('Add at least one structured condition.');
      return;
    }
    if (evidenceReqs.length === 0) {
      setFormError('Specify at least one evidence requirement.');
      return;
    }
    if (draftRationale.trim().length < 10) {
      setFormError('Provide a rationale of at least 10 characters.');
      return;
    }

    setSaving(true);
    try {
      if (mode === 'create') {
        const created = await scrnApi.createCandidateDraft({
          title,
          description: description || title,
          conditions,
          time_window: timeWindow,
          exclusions,
          evidence_requirements: evidenceReqs,
          rationale: draftRationale,
          owner: 'Demo Analyst',
          source_case_id: seedFromCase?.id,
        });
        onClearSeedCase();
        await onCandidatesChanged();
        setSelectedId(created.id);
        setMode('view');
        setStatusBanner(`Created local draft candidate ${created.id} (${created.version}).`);
      } else if (mode === 'edit' && selectedCandidate) {
        const updated = await scrnApi.updateCandidateDraft(selectedCandidate.id, {
          title,
          description,
          conditions,
          time_window: timeWindow,
          exclusions,
          evidence_requirements: evidenceReqs,
          rationale: draftRationale,
        });
        await onCandidatesChanged();
        setMode('view');
        setStatusBanner(`Updated ${updated.id} to ${updated.version}.`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save draft candidate.');
    } finally {
      setSaving(false);
    }
  };

  const handleTransition = async (nextStatus: TypologyStatus) => {
    if (!selectedCandidate) return;
    setTransitionError(null);
    setStatusBanner(null);

    if (
      nextStatus === 'In Review' ||
      nextStatus === 'Shadow Mode' ||
      nextStatus === 'Approved (Demo Only)'
    ) {
      const check = validateCandidateSubmission(
        selectedCandidate,
        reviewer,
        transitionRationale
      );
      if (!check.valid) {
        setTransitionError(check.error ?? 'Missing reviewer or rationale.');
        return;
      }
    } else if (transitionRationale.trim().length < 8) {
      setTransitionError('Provide a rationale (at least 8 characters) before transitioning.');
      return;
    }

    setSaving(true);
    try {
      const updated = await scrnApi.transitionCandidateStatus({
        candidate_id: selectedCandidate.id,
        next_status: nextStatus,
        reviewer,
        rationale: transitionRationale,
        actor: reviewer || 'Demo Reviewer',
      });
      await onCandidatesChanged();
      setTransitionRationale('');
      setStatusBanner(
        `${updated.id} moved to "${updated.status}" (${updated.version}). Demo state only — no live bank rule activated.`
      );
    } catch (err) {
      setTransitionError(err instanceof Error ? err.message : 'Transition failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <p className="text-xs font-mono text-slate-500">
            SIMULATED DATA · HUMAN-IN-THE-LOOP TYPOLOGY GOVERNANCE
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Typology Lab</h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Draft, review, and govern structured behavioral patterns. Candidates remain in Draft or{' '}
            <TermTooltip term="shadow mode" /> until explicit human approval, which affects demo state only.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Draft Candidate</span>
        </button>
      </div>

      {/* Explicit Demo Governance Guardrail */}
      <div className="bg-amber-50/70 border border-amber-200 rounded-md px-4 py-3 text-xs text-slate-800 flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          <strong>Demo Governance Notice:</strong> Approval changes local prototype state only
          (&ldquo;Approved (Demo Only)&rdquo;) and does not activate a production bank rule. Candidates
          are never auto-promoted by models or LLMs.
        </span>
      </div>

      {statusBanner && (
        <div role="status" className="bg-emerald-50 border border-emerald-200 rounded-md px-4 py-3 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
          <span>{statusBanner}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Candidate List */}
        <section aria-label="Candidate detection list" className="lg:col-span-5 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
          <div className="px-4 py-3 bg-slate-50 text-xs font-semibold text-slate-700">
            Detection Candidates ({candidates.length})
          </div>
          {candidates.map((cand) => {
            const isSel = mode === 'view' && selectedCandidate?.id === cand.id;
            const createdFmt = formatUtcToLocal(cand.created_at);
            return (
              <button
                key={cand.id}
                type="button"
                onClick={() => {
                  onClearSeedCase();
                  setSelectedId(cand.id);
                  setMode('view');
                  setTransitionError(null);
                }}
                className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                  isSel ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-semibold text-slate-900">
                    {cand.id} · {cand.version}
                  </span>
                  <CandidateStatusLabel status={cand.status} />
                </div>
                <div className="text-sm font-semibold text-slate-900 leading-snug">{cand.title}</div>
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
                  <span>{cand.owner}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{createdFmt.localLabel}</span>
                </div>
                {cand.last_replay_summary && (
                  <div className="text-xs text-slate-600 pt-0.5">
                    Last replay: {cand.last_replay_summary}
                  </div>
                )}
              </button>
            );
          })}
        </section>

        {/* Right: Structured Form or Detail + Review Workflow */}
        <section aria-label="Candidate detail or draft editor" className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
          {(mode === 'create' || mode === 'edit') ? (
            <form onSubmit={handleSaveForm} className="space-y-5">
              <div className="border-b border-slate-200 pb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {mode === 'create' ? 'Create Structured Draft Candidate' : `Edit Draft ${selectedCandidate?.id}`}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Structured conditions only — arbitrary code entry is disabled.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClearSeedCase();
                    setMode('view');
                  }}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>

              {seedFromCase && (
                <div className="rounded-md border border-blue-200 bg-blue-50/50 p-3 text-xs text-slate-700 space-y-1">
                  <p><strong>Source case:</strong> <span className="font-mono">{seedFromCase.id}</span></p>
                  <p><strong>Recorded finding:</strong> {seedFromCase.dispositions[0]?.action ?? 'Missing'} · <span className="font-mono">{seedFromCase.dispositions[0]?.id ?? 'No disposition'}</span></p>
                  <p><strong>Evidence to cite:</strong> {seedFromCase.evidence_records.length} case evidence records</p>
                  <p className="text-slate-600">The saved draft captures the case's latest audited detector-policy version and evidence IDs.</p>
                  <ul className="list-disc list-inside font-mono text-slate-600">
                    {seedFromCase.evidence_records.map((item) => <li key={item.id}>{item.id}</li>)}
                  </ul>
                </div>
              )}

              <div>
                <label htmlFor="cand-title" className="block text-xs font-medium text-slate-700 mb-1">
                  Candidate Title
                </label>
                <input
                  id="cand-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Rapid Recipient Forward + Cash-Out Correlation"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label htmlFor="cand-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Plain-Language Description
                </label>
                <textarea
                  id="cand-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the behavioral pattern and why it merits human review..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-700">Structured Conditions</span>
                  <button
                    type="button"
                    onClick={handleAddCondition}
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    + Add Condition
                  </button>
                </div>
                <div className="space-y-2">
                  {conditions.map((cond, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <select
                        aria-label={`Condition ${idx + 1} field`}
                        value={cond.field}
                        onChange={(e) => {
                          const next = [...conditions];
                          next[idx] = { ...cond, field: e.target.value };
                          setConditions(next);
                        }}
                        className="sm:col-span-5 px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        {CONDITION_FIELDS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={`Condition ${idx + 1} operator`}
                        value={cond.operator}
                        onChange={(e) => {
                          const next = [...conditions];
                          next[idx] = { ...cond, operator: e.target.value };
                          setConditions(next);
                        }}
                        className="sm:col-span-2 px-2 py-2 text-xs border border-slate-300 rounded-md bg-white font-mono"
                      >
                        {CONDITION_OPERATORS.map((op) => (
                          <option key={op} value={op}>
                            {op}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={`Condition ${idx + 1} threshold`}
                        type="text"
                        value={cond.value}
                        onChange={(e) => {
                          const next = [...conditions];
                          next[idx] = { ...cond, value: e.target.value };
                          setConditions(next);
                        }}
                        className="sm:col-span-4 px-2.5 py-2 text-xs border border-slate-300 rounded-md"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveCondition(idx)}
                        disabled={conditions.length <= 1}
                        className="sm:col-span-1 text-xs text-red-700 hover:underline disabled:opacity-40"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="cand-window" className="block text-xs font-medium text-slate-700 mb-1">
                  Time Window
                </label>
                <input
                  id="cand-window"
                  type="text"
                  value={timeWindow}
                  onChange={(e) => setTimeWindow(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cand-exclusions" className="block text-xs font-medium text-slate-700 mb-1">
                    Exclusions (one per line)
                  </label>
                  <textarea
                    id="cand-exclusions"
                    rows={3}
                    value={exclusionsText}
                    onChange={(e) => setExclusionsText(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="cand-evidence" className="block text-xs font-medium text-slate-700 mb-1">
                    Evidence Requirements (one per line)
                  </label>
                  <textarea
                    id="cand-evidence"
                    rows={3}
                    value={evidenceReqText}
                    onChange={(e) => setEvidenceReqText(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="cand-rationale" className="block text-xs font-medium text-slate-700 mb-1">
                  Author Rationale (Required)
                </label>
                <textarea
                  id="cand-rationale"
                  rows={2}
                  value={draftRationale}
                  onChange={(e) => setDraftRationale(e.target.value)}
                  placeholder="Why should this candidate be evaluated?"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              {formError && (
                <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2.5">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
                >
                  {saving ? 'Saving…' : mode === 'create' ? 'Save Draft Candidate' : 'Update Draft Candidate'}
                </button>
              </div>
            </form>
          ) : selectedCandidate ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
                    <span>{selectedCandidate.id}</span>
                    <span>·</span>
                    <span>{selectedCandidate.version}</span>
                    <span>·</span>
                    <CandidateStatusLabel status={selectedCandidate.status} />
                  </div>
                  <h2 className="mt-1 text-lg font-bold text-slate-900">{selectedCandidate.title}</h2>
                  <p className="mt-1 text-sm text-slate-600">{selectedCandidate.description}</p>
                </div>

                {(selectedCandidate.status === 'Draft' || selectedCandidate.status === 'In Review') && (
                  <button
                    type="button"
                    onClick={() => openEditForm(selectedCandidate)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 shrink-0"
                  >
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit Draft</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="font-semibold text-slate-700">Author / Owner: </span>
                  <span className="text-slate-600">{selectedCandidate.owner}</span>
                </div>
                <div>
                  <span className="font-semibold text-slate-700">Reviewer: </span>
                  <span className="text-slate-600">{selectedCandidate.reviewer ?? 'Unassigned'}</span>
                </div>
                <div>
                  <span className="font-semibold text-slate-700">Time Window: </span>
                  <span className="text-slate-600">{selectedCandidate.time_window}</span>
                </div>
                {selectedCandidate.source_case_id && (
                  <div>
                    <span className="font-semibold text-slate-700">Source Case: </span>
                    <span className="font-mono text-slate-700">{selectedCandidate.source_case_id}</span>
                  </div>
                )}
                {selectedCandidate.source_disposition_id && (
                  <div>
                    <span className="font-semibold text-slate-700">Source Finding: </span>
                    <span className="font-mono text-slate-700">{selectedCandidate.source_disposition_id}</span>
                  </div>
                )}
                {selectedCandidate.source_policy_version && (
                  <div>
                    <span className="font-semibold text-slate-700">Source Policy Version: </span>
                    <span className="font-mono text-slate-700">{selectedCandidate.source_policy_version}</span>
                  </div>
                )}
                {selectedCandidate.source_evidence_ids?.length ? (
                  <div className="sm:col-span-2">
                    <span className="font-semibold text-slate-700">Cited Case Evidence: </span>
                    <span className="font-mono text-slate-600">{selectedCandidate.source_evidence_ids.join(', ')}</span>
                  </div>
                ) : null}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-700 mb-2">
                  Human-Readable Conditions
                </h3>
                <ul className="space-y-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md p-3">
                  {selectedCandidate.conditions.map((c, idx) => (
                    <li key={idx} className="font-mono text-slate-800">
                      {c.field} <span className="text-blue-700 font-semibold">{c.operator}</span> {c.value}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <h3 className="font-semibold text-slate-700 mb-1.5">Exclusions</h3>
                  <ul className="list-disc list-inside space-y-1 text-slate-600">
                    {selectedCandidate.exclusions.map((ex, i) => (
                      <li key={i}>{ex}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-700 mb-1.5">Evidence Requirements</h3>
                  <ul className="list-disc list-inside space-y-1 text-slate-600">
                    {selectedCandidate.evidence_requirements.map((req, i) => (
                      <li key={i}>{req}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="text-xs">
                <h3 className="font-semibold text-slate-700 mb-1">Rationale</h3>
                <p className="text-slate-700 bg-slate-50 border border-slate-200 rounded p-3">
                  {selectedCandidate.rationale}
                </p>
              </div>

              {/* Human Review & Approval Controls */}
              <div className="border-t border-slate-200 pt-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Human Review & Status Transition (Demo Only)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="cand-reviewer" className="block text-xs font-medium text-slate-700 mb-1">
                      Human Reviewer (Required)
                    </label>
                    <input
                      id="cand-reviewer"
                      type="text"
                      value={reviewer}
                      onChange={(e) => setReviewer(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label htmlFor="cand-trans-rationale" className="block text-xs font-medium text-slate-700 mb-1">
                      Review / Approval Rationale (Required)
                    </label>
                    <input
                      id="cand-trans-rationale"
                      type="text"
                      value={transitionRationale}
                      onChange={(e) => setTransitionRationale(e.target.value)}
                      placeholder="Document review decision..."
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                {transitionError && (
                  <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2.5">
                    {transitionError}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleTransition('In Review')}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Submit for Review
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleTransition('Shadow Mode')}
                    className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                  >
                    Move to Shadow Mode
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleTransition('Approved (Demo Only)')}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800"
                  >
                    Approve (Demo Only)
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleTransition('Rejected')}
                    className="px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleTransition('Rolled Back')}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200"
                  >
                    Roll Back
                  </button>
                </div>
              </div>

              {/* Version History */}
              <div className="border-t border-slate-200 pt-4">
                <h3 className="text-xs font-semibold text-slate-700 mb-2">Version History</h3>
                <ul className="space-y-2 text-xs">
                  {selectedCandidate.version_history.map((vh, i) => {
                    const fmt = formatUtcToLocal(vh.timestamp);
                    return (
                      <li key={i} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-1.5 border-b border-slate-100 last:border-b-0">
                        <div>
                          <span className="font-mono font-semibold text-slate-900">{vh.version}</span>
                          <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
                          <span className="text-slate-700">{vh.summary}</span>
                          {vh.previous_conditions && <details><summary>Conditions in {vh.previous_version}</summary>
                            <ul>{vh.previous_conditions.map((r, n) => <li key={n}>{r.field} {r.operator} {r.value}</li>)}</ul>
                          </details>}
                        </div>
                        <span className="font-mono text-slate-500 tabular-nums shrink-0">
                          {vh.actor} · {fmt.localLabel}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Select a candidate to inspect or create a new draft.</p>
          )}
        </section>
      </div>
    </div>
  );
}

