import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, FilePlus2, AlertCircle } from 'lucide-react';
import { INSTITUTIONS } from '../data/mockScenarios';
import { scrnApi, type CaseNormalizedEvidenceBundle } from '../services/scrnApi';
import type { Case, DispositionAction, EvidenceRequestActionInput } from '../types/scrn';
import { EvidenceRequestPanel } from './EvidenceRequestPanel';
import {
  buildCaseSummaryTemplate,
  formatInrMinor,
  formatUtcToLocal,
  validateDispositionInput,
} from '../utils/scrnLogic';
import { CaseRelationshipGraph } from './CaseRelationshipGraph';
import { CaseStatusLabel, PriorityLabel } from './StatusText';
import { EventReplay } from './EventReplay';
import { TermTooltip } from './TermTooltip';

interface CaseDetailPageProps {
  caseId: string;
  onBackToQueue: () => void;
  onCaseUpdated: (updated: Case) => void;
  onCreateCandidateFromCase: (caseItem: Case) => void;
}

const DISPOSITION_ACTIONS: DispositionAction[] = [
  'Confirm',
  'Escalate',
  'Dismiss',
  'Need more information',
];

export function CaseDetailPage({
  caseId,
  onBackToQueue,
  onCaseUpdated,
  onCreateCandidateFromCase,
}: CaseDetailPageProps) {
  const [replaying,setReplaying] = useState(false);
  const [bundle, setBundle] = useState<CaseNormalizedEvidenceBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedAction, setSelectedAction] = useState<DispositionAction | null>(null);
  const [rationale, setRationale] = useState('');
  const [dispositionError, setDispositionError] = useState<string | null>(null);
  const [dispositionSavedMsg, setDispositionSavedMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSelectedAction(null);
    setRationale('');
    setDispositionError(null);
    setDispositionSavedMsg(null);

    scrnApi
      .getCaseDetail(caseId)
      .then((res) => {
        if (active) setBundle(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load case detail.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [caseId]);

  const handleSaveDisposition = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispositionError(null);
    setDispositionSavedMsg(null);

    const validation = validateDispositionInput(selectedAction, rationale);
    if (!validation.valid) {
      setDispositionError(validation.error ?? 'Invalid disposition input.');
      return;
    }
    if (!selectedAction || !bundle) return;

    setSubmitting(true);
    try {
      const res = await scrnApi.submitDisposition({
        case_id: bundle.caseItem.id,
        action: selectedAction,
        rationale,
        actor: 'Demo Analyst',
      });
      setBundle({ ...bundle, caseItem: res.updated_case });
      onCaseUpdated(res.updated_case);
      setDispositionSavedMsg(
        `Disposition "${selectedAction}" recorded to local demo audit log (${res.audit_event.id}).`
      );
      setRationale('');
      setSelectedAction(null);
    } catch (err) {
      setDispositionError(err instanceof Error ? err.message : 'Failed to save disposition.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordEvidenceRequestAction = async (input: EvidenceRequestActionInput) => {
    const result = await scrnApi.recordEvidenceRequestAction(input);
    setBundle((current) => current ? { ...current, caseItem: result.updated_case } : current);
    onCaseUpdated(result.updated_case);
  };

  if (loading) {
    return (
      <div role="status" className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="h-5 w-64 bg-slate-200 rounded animate-pulse" />
        <div className="h-24 w-full bg-slate-100 rounded animate-pulse" />
        <div className="h-64 w-full bg-slate-100 rounded animate-pulse" />
      </div>
    );
  }

  if (error || !bundle) {
    return (
      <div role="alert" className="bg-white border border-red-200 rounded-lg p-6 space-y-3">
        <div className="flex items-center gap-2 text-red-700 font-semibold">
          <AlertCircle className="h-5 w-5" aria-hidden="true" />
          <span>Case unavailable</span>
        </div>
        <p className="text-sm text-slate-600">{error ?? 'Case record not found.'}</p>
        <button
          type="button"
          onClick={onBackToQueue}
          className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800"
        >
          Return to Case Queue
        </button>
      </div>
    );
  }

  if (replaying) return <EventReplay key={caseId} bundle={bundle} close={()=>setReplaying(false)} />;

  const { caseItem, customer, accounts, devices, ips, counterparties, cashOuts, transactions, incidentReports } = bundle;
  const primaryAccount = accounts.find((a) => a.id === caseItem.primary_account_id);
  const latestDisposition = [...caseItem.dispositions].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const canCreateCandidate = Boolean(latestDisposition && ['Confirm', 'Escalate', 'Dismiss'].includes(latestDisposition.action));
  const createdFmt = formatUtcToLocal(caseItem.created_at);
  const updatedFmt = formatUtcToLocal(caseItem.updated_at);

  const deterministicSummary = buildCaseSummaryTemplate(
    caseItem,
    customer?.masked_label ?? caseItem.customer_id,
    primaryAccount?.masked_number ?? caseItem.primary_account_id,
    transactions,
    cashOuts,
    incidentReports
  );

  // Build chronological timeline from transactions, cash-outs, and incident reports
  const timelineItems = [
    ...transactions.map((t) => {
      const fromAcc = accounts.find((a) => a.id === t.from_account_id)?.masked_number ?? t.from_account_id;
      const toAcc =
        accounts.find((a) => a.id === t.to_account_id)?.masked_number ??
        counterparties.find((cp) => cp.id === t.to_account_id)?.masked_label ??
        t.to_account_id;
      const fromInst = INSTITUTIONS.find((i) => i.id === t.institution_from_id)?.short_code ?? t.institution_from_id;
      const toInst = INSTITUTIONS.find((i) => i.id === t.institution_to_id)?.short_code ?? t.institution_to_id;
      return {
        id: t.id,
        kind: t.from_account_id === caseItem.primary_account_id ? 'Sender Transfer' : 'Onward Transfer',
        title: `${fromAcc} (${fromInst}) → ${toAcc} (${toInst}) · ${formatInrMinor(t.amount_minor, true)}`,
        detail: `${t.channel} · ${t.note}`,
        event_time: t.event_time,
        observed_at: t.observed_at,
        is_cross_institution: t.is_cross_institution,
      };
    }),
    ...cashOuts.map((co) => ({
      id: co.id,
      kind: 'Cash-Out Event',
      title: `${co.channel} (${co.status}) · ${formatInrMinor(co.amount_minor, true)}`,
      detail: `${co.location_label}`,
      event_time: co.event_time,
      observed_at: co.observed_at,
      is_cross_institution: co.is_cross_institution,
    })),
    ...incidentReports.map((ir) => ({
      id: ir.id,
      kind: 'Incident Report',
      title: `${ir.report_channel} (+${ir.delay_minutes}m after initial event)`,
      detail: ir.summary_text,
      event_time: ir.event_time,
      observed_at: ir.observed_at,
      is_cross_institution: false,
    })),
  ].sort((a, b) => a.event_time.localeCompare(b.event_time));

  const observedEvidence = caseItem.evidence_records.filter((e) => e.category === 'observed');
  const derivedEvidence = caseItem.evidence_records.filter((e) => e.category === 'derived');
  const hypotheses = caseItem.evidence_records.filter((e) => e.category === 'hypothesis');
  const unavailableInfo = caseItem.evidence_records.filter((e) => e.category === 'unavailable');
  const counterevidence = caseItem.evidence_records.filter((e) => e.category === 'counterevidence');

  return (
    <div className="space-y-8">
      {/* Top breadcrumb/back bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToQueue}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Case Queue</span>
        </button>

        <button className="border rounded-md px-3 py-2" onClick={()=>setReplaying(true)}>Event replay</button>
        <button
          type="button"
          onClick={() => onCreateCandidateFromCase(caseItem)}
          disabled={!canCreateCandidate}
          title={!canCreateCandidate ? 'Record a final Confirm, Escalate, or Dismiss disposition before drafting a typology.' : 'Create a draft with cited case evidence and policy provenance.'}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
        >
          <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Create Draft Candidate from Pattern</span>
        </button>
        {!canCreateCandidate && (
          <p className="text-xs text-slate-500">Record a final Confirm, Escalate, or Dismiss finding to use this case as policy evidence.</p>
        )}
      </div>

      {/* Case Summary Header */}
      <section aria-label="Case summary header" className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-mono font-semibold text-amber-700">SIMULATED CASE</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="font-mono font-semibold text-slate-900">{caseItem.id}</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <PriorityLabel priority={caseItem.review_priority} />
          <span aria-hidden="true" className="text-slate-300">·</span>
          <CaseStatusLabel status={caseItem.status} />
        </div>

        <h1 className="text-xl font-bold text-slate-900 leading-snug">{caseItem.title}</h1>

        <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-4 leading-relaxed">
          {deterministicSummary}
        </p>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 font-mono tabular-nums pt-1">
          <span>
            Created: {createdFmt.localLabel} ({createdFmt.tzLabel})
          </span>
          <span>
            Updated: {updatedFmt.localLabel} ({updatedFmt.tzLabel})
          </span>
          <span>
            Flagged Total: {formatInrMinor(caseItem.total_flagged_amount_minor, true)}
          </span>
        </div>
      </section>

      <EvidenceRequestPanel
        caseItem={caseItem}
        onRecordAction={handleRecordEvidenceRequestAction}
      />

      {/* Main 2-column Investigation Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 8 columns: Graph, Timeline, Evidence Classification */}
        <div className="xl:col-span-8 space-y-6">
          {/* Interactive Relationship Graph */}
          <section aria-label="Relationship graph" className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 mb-4">
              <h2 className="text-base font-semibold text-slate-900">
                Entity & Transfer Trail (<TermTooltip term="fan-out" /> / <TermTooltip term="fan-in" />)
              </h2>
              <span className="text-xs font-mono text-slate-500">
                {caseItem.linked_entity_count} linked entities
              </span>
            </div>
            <CaseRelationshipGraph
              customer={customer}
              accounts={accounts}
              devices={devices}
              ips={ips}
              cashOuts={cashOuts}
              links={caseItem.entity_links}
              evidenceRecords={caseItem.evidence_records}
            />
          </section>

          {/* Chronological Timeline */}
          <section aria-label="Chronological event timeline" className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Chronological Event Timeline</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Displays both <span className="font-mono">event_time</span> and{' '}
                  <span className="font-mono">observed_at</span> (<TermTooltip term="point-in-time" /> visibility).
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">SIMULATED DATA</span>
            </div>

            <ol className="mt-4 divide-y divide-slate-100">
              {timelineItems.map((item) => {
                const evtFmt = formatUtcToLocal(item.event_time);
                const obsFmt = formatUtcToLocal(item.observed_at);
                return (
                  <li key={item.id} className="py-4 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">{item.kind}</span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="font-mono text-slate-600">{item.id}</span>
                        {item.is_cross_institution && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className="font-mono text-amber-700 font-medium">
                              SIMULATED CROSS-INSTITUTION DATA
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="text-sm font-medium text-slate-900">{item.title}</div>
                    <p className="text-xs text-slate-600">{item.detail}</p>

                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs font-mono tabular-nums text-slate-500 pt-1">
                      <span>
                        event_time: {evtFmt.localLabel} ({evtFmt.tzLabel})
                      </span>
                      <span>
                        observed_at: {obsFmt.localLabel} ({obsFmt.tzLabel})
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          {/* Evidence vs Derived vs Hypotheses vs Unavailable vs Counterevidence */}
          <section aria-label="Evidence classification" className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Evidence Classification & Epistemic Boundaries
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Separates directly observed facts from derived correlations, investigative hypotheses, counterevidence, and unavailable data.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">Observed Evidence</h3>
                <ul className="space-y-3 text-xs">
                  {observedEvidence.map((ev) => (
                    <li key={ev.id} className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                      <div className="font-semibold text-slate-900">{ev.title}</div>
                      <p className="text-slate-600 leading-relaxed">{ev.detail}</p>
                      <div className="font-mono text-slate-500">
                        {ev.id} · Ref: {ev.source_ref}
                      </div>
                    </li>
                  ))}
                  {observedEvidence.length === 0 && (
                    <li className="text-slate-500">No directly observed evidence records.</li>
                  )}
                </ul>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">Derived Signals</h3>
                <ul className="space-y-3 text-xs">
                  {derivedEvidence.map((ev) => (
                    <li key={ev.id} className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                      <div className="font-semibold text-slate-900">{ev.title}</div>
                      <p className="text-slate-600 leading-relaxed">{ev.detail}</p>
                      <div className="font-mono text-slate-500">
                        {ev.id} · Ref: {ev.source_ref}
                      </div>
                    </li>
                  ))}
                  {derivedEvidence.length === 0 && (
                    <li className="text-slate-500">No derived linkage records attached.</li>
                  )}
                </ul>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">Investigative Hypotheses</h3>
                <ul className="space-y-3 text-xs">
                  {hypotheses.map((ev) => (
                    <li key={ev.id} className="p-3 bg-amber-50/50 border border-amber-200 rounded-md space-y-1">
                      <div className="font-semibold text-slate-900">{ev.title}</div>
                      <p className="text-slate-700 leading-relaxed">{ev.detail}</p>
                      <div className="font-mono text-slate-500">{ev.id} (Unverified hypothesis)</div>
                    </li>
                  ))}
                  {hypotheses.length === 0 && (
                    <li className="text-slate-500">No hypothesis notes recorded.</li>
                  )}
                </ul>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">Unavailable Information</h3>
                <ul className="space-y-3 text-xs">
                  {unavailableInfo.map((ev) => (
                    <li key={ev.id} className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                      <div className="font-semibold text-slate-900">{ev.title}</div>
                      <p className="text-slate-600 leading-relaxed">{ev.detail}</p>
                      <div className="font-mono text-slate-500">{ev.id} · Telemetry gap</div>
                    </li>
                  ))}
                  {unavailableInfo.length === 0 && (
                    <li className="text-slate-500">No explicit telemetry gaps flagged.</li>
                  )}
                </ul>
              </div>
            </div>

            {counterevidence.length > 0 && (
              <div className="pt-2 border-t border-slate-200">
                <h3 className="text-sm font-semibold text-emerald-800 mb-2">
                  Counterevidence & Benign Explanations
                </h3>
                <ul className="space-y-2 text-xs">
                  {counterevidence.map((ev) => (
                    <li key={ev.id} className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-md space-y-1">
                      <div className="font-semibold text-slate-900">{ev.title}</div>
                      <p className="text-slate-700 leading-relaxed">{ev.detail}</p>
                      <div className="font-mono text-slate-500">
                        {ev.id} · Ref: {ev.source_ref}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>

        {/* Right 4 columns: Why This Case Was Raised + Disposition Form + Case Audit History */}
        <aside className="xl:col-span-4 space-y-6">
          {/* Why this case was raised */}
          <section aria-label="Why this case was raised" className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-semibold text-slate-900">Why This Case Was Raised</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Each signal exposes its evidentiary nature, source IDs, window, and limitations.
              </p>
            </div>

            <div className="space-y-4">
              {caseItem.signals.map((sig) => {
                const evtFmt = formatUtcToLocal(sig.event_time);
                const obsFmt = formatUtcToLocal(sig.observed_at);
                return (
                  <article
                    key={sig.id}
                    className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-blue-800">
                        {sig.signal_nature}
                      </span>
                      <span className="font-mono text-slate-500">{sig.id}</span>
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900">{sig.name}</h3>
                    <p className="text-slate-700 leading-relaxed">{sig.plain_explanation}</p>

                    <dl className="space-y-1 pt-1 border-t border-slate-200 text-slate-600">
                      <div>
                        <dt className="inline font-semibold text-slate-700">Source Evidence: </dt>
                        <dd className="inline font-mono">{sig.source_evidence_ids.join(', ')}</dd>
                      </div>
                      <div>
                        <dt className="inline font-semibold text-slate-700">Window: </dt>
                        <dd className="inline">{sig.time_window}</dd>
                      </div>
                      <div className="font-mono tabular-nums">
                        <dt className="inline font-sans font-semibold text-slate-700">Event / Observed: </dt>
                        <dd className="inline">
                          {evtFmt.localLabel} / {obsFmt.localLabel} ({obsFmt.tzLabel})
                        </dd>
                      </div>
                      <div>
                        <dt className="inline font-semibold text-slate-700">Limitations: </dt>
                        <dd className="inline">{sig.limitations}</dd>
                      </div>
                    </dl>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Human Disposition Panel (Strictly no freeze/block/recall/recovery controls) */}
          <section aria-label="Human investigator disposition" className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-semibold text-slate-900">Human Disposition</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Decisions update demo state only and never freeze accounts, reverse transfers, or recover funds.
              </p>
            </div>

            <form onSubmit={handleSaveDisposition} className="space-y-4">
              <div>
                <div className="text-xs font-medium text-slate-700 mb-2">
                  Select Disposition Action
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {DISPOSITION_ACTIONS.map((act) => {
                    const active = selectedAction === act;
                    return (
                      <button
                        key={act}
                        type="button"
                        onClick={() => {
                          setSelectedAction(act);
                          setDispositionError(null);
                        }}
                        aria-pressed={active}
                        className={`px-3 py-2 text-xs font-medium rounded-md border text-center transition-colors ${
                          active
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {act}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label htmlFor="disposition-rationale" className="block text-xs font-medium text-slate-700 mb-1">
                  Required Investigative Rationale
                </label>
                <textarea
                  id="disposition-rationale"
                  rows={3}
                  value={rationale}
                  onChange={(e) => {
                    setRationale(e.target.value);
                    if (dispositionError) setDispositionError(null);
                  }}
                  placeholder="Document observed evidence, counterevidence, and reason for disposition..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-900 placeholder:text-slate-400"
                />
              </div>

              {dispositionError && (
                <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2.5">
                  {dispositionError}
                </div>
              )}

              {dispositionSavedMsg && (
                <div
                  role="status"
                  className="flex items-start gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2.5"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{dispositionSavedMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Recording Disposition…' : 'Save Disposition to Audit Log'}
              </button>
            </form>

            {/* Case-level disposition history */}
            <div className="pt-3 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-700 mb-2">
                Recorded Case Dispositions ({caseItem.dispositions.length})
              </h3>
              {caseItem.dispositions.length === 0 ? (
                <p className="text-xs text-slate-500">No analyst dispositions recorded yet.</p>
              ) : (
                <ul className="space-y-2">
                  {caseItem.dispositions.map((d) => {
                    const ts = formatUtcToLocal(d.created_at);
                    return (
                      <li key={d.id} className="p-2.5 bg-slate-50 border border-slate-200 rounded text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                          <span>{d.action}</span>
                          <span className="font-mono text-slate-500 tabular-nums">{ts.localLabel}</span>
                        </div>
                        <p className="text-slate-700">{d.rationale}</p>
                        <div className="text-slate-500 font-mono">
                          {d.actor} · {d.id}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

