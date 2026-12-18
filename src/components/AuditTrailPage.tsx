import { useState } from 'react';
import { Lock } from 'lucide-react';
import type { AuditEvent } from '../types/scrn';
import { formatUtcToLocal } from '../utils/scrnLogic';

interface AuditTrailPageProps {
  auditEvents: AuditEvent[];
}

export function AuditTrailPage({ auditEvents }: AuditTrailPageProps) {
  const [targetFilter, setTargetFilter] = useState<'all' | AuditEvent['target_type']>('all');

  const filtered = auditEvents.filter((ev) =>
    targetFilter === 'all' ? true : ev.target_type === targetFilter
  );

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-slate-500">SIMULATED DATA · APPEND-ONLY LOG</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Audit Trail</h1>
          <p className="mt-1 text-sm text-slate-600">
            Chronological record of demo investigator dispositions, evidence-request decisions, candidate reviews, shadow replays, and simulator runs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="audit-filter" className="text-xs font-medium text-slate-700">
            Filter scope:
          </label>
          <select
            id="audit-filter"
            value={targetFilter}
            onChange={(e) => setTargetFilter(e.target.value as 'all' | AuditEvent['target_type'])}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="all">All events ({auditEvents.length})</option>
            <option value="case">Case dispositions</option>
            <option value="evidence_request">Evidence-request decisions</option>
            <option value="candidate">Typology candidates</option>
            <option value="replay">Shadow replays</option>
            <option value="simulator">Demo simulator</option>
          </select>
        </div>
      </div>

      {/* Prototype Audit Disclaimer */}
      <div className="bg-slate-100 border border-slate-200 rounded-md px-4 py-3 text-xs text-slate-700 flex items-center gap-2.5">
        <Lock className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
        <span>
          <strong>Local Prototype Audit Log:</strong> Stored in browser demo state only. Past entries
          cannot be edited or deleted in the UI, though this prototype store is not tamper-proof
          production evidence.
        </span>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No audit events match the selected filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Timestamp (Local / UTC)</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Case / Candidate ID</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Detector Ver.</th>
                  <th className="py-3 px-4">Replay Ref.</th>
                  <th className="py-3 px-4">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filtered.map((ev) => {
                  const fmt = formatUtcToLocal(ev.timestamp);
                  return (
                    <tr key={ev.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-700">
                        <div>{fmt.localLabel} ({fmt.tzLabel})</div>
                        <div className="text-slate-400">{fmt.utcLabel}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-900 font-medium whitespace-nowrap">
                        {ev.actor}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-800 whitespace-nowrap">
                        {ev.target_id}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                        {ev.action}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                        {ev.detector_version ?? '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                        {ev.related_replay_id ?? '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-700 max-w-md">{ev.rationale}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
