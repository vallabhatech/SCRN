import {
  ACCOUNTS,
  CASHOUT_EVENTS,
  COUNTERPARTIES,
  CUSTOMERS,
  DEVICES,
  INCIDENT_REPORTS,
  INSTITUTIONS,
  IP_ADDRESSES,
  REPLAY_WINDOWS,
  TRANSACTIONS,
  buildCaseForScenario,
  buildEventLogForScenario,
  createInitialSeedState,
} from '../data/mockScenarios.ts';
import type {
  AuditEvent,
  Case,
  DemoScenarioId,
  Disposition,
  EvidenceRequestAction,
  EvidenceRequestActionInput,
  EvidenceRequestActionResponse,
  ListCasesRequest,
  ListCasesResponse,
  ReplayRun,
  ScrnStoreState,
  StartReplayRequest,
  SubmitDispositionRequest,
  SubmitDispositionResponse,
  TypologyCandidate,
  TypologyPolicySnapshot,
  TypologyStatus,
} from '../types/scrn';
import {
  buildEvidenceRequestRecommendations,
  computeDetectorMetricsForWindow,
  evaluateTemporalComparison,
  filterAndSortCases,
  mapDispositionToCaseStatus,
  validateCandidateSubmission,
  validateDispositionInput,
  validateEvidenceRequestActionInput,
  validateTypologyConditions,
} from '../utils/scrnLogic.ts';

const STORAGE_KEY = 'scrn_prototype_store_v1';

function loadStore(): ScrnStoreState {
  if (typeof window === 'undefined') {
    return createInitialSeedState();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seeded = createInitialSeedState();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw) as ScrnStoreState;
    if (!parsed || !Array.isArray(parsed.cases) || !Array.isArray(parsed.candidates)) {
      const seeded = createInitialSeedState();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    return parsed;
  } catch {
    return createInitialSeedState();
  }
}

function saveStore(state: ScrnStoreState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted sandboxes
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function policySnapshot(candidate: TypologyCandidate): TypologyPolicySnapshot {
  return {
    version: candidate.version,
    title: candidate.title,
    description: candidate.description,
    conditions: candidate.conditions.map((condition) => ({ ...condition })),
    time_window: candidate.time_window,
    exclusions: [...candidate.exclusions],
    evidence_requirements: [...candidate.evidence_requirements],
    rationale: candidate.rationale,
    status: candidate.status,
  };
}

function buildEntitySearchMap(cases: Case[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const c of cases) {
    const cust = CUSTOMERS[c.customer_id]?.masked_label ?? '';
    const acct = ACCOUNTS[c.primary_account_id]?.masked_number ?? '';
    const devLabels = c.device_ids.map((d) => DEVICES[d]?.masked_label ?? '').join(' ');
    const cpLabels = c.counterparty_ids.map((cp) => COUNTERPARTIES[cp]?.masked_label ?? '').join(' ');
    const instLabels = c.involved_institution_ids
      .map((iid) => INSTITUTIONS.find((i) => i.id === iid)?.name ?? '')
      .join(' ');
    map[c.id] = `${cust} ${acct} ${devLabels} ${cpLabels} ${instLabels}`;
  }
  return map;
}

export interface CaseNormalizedEvidenceBundle {
  caseItem: Case;
  customer: typeof CUSTOMERS[string] | undefined;
  accounts: Array<typeof ACCOUNTS[string]>;
  devices: Array<typeof DEVICES[string]>;
  ips: Array<typeof IP_ADDRESSES[string]>;
  counterparties: Array<typeof COUNTERPARTIES[string]>;
  transactions: typeof TRANSACTIONS;
  cashOuts: typeof CASHOUT_EVENTS;
  incidentReports: typeof INCIDENT_REPORTS;
}

export function createWorkbench(read = loadStore, write = saveStore, pause = delay) {
 return {
  // FastAPI future endpoint: GET /api/v1/cases
  async listCases(
    req: ListCasesRequest = {},
    options?: { simulateError?: boolean; latencyMs?: number }
  ): Promise<ListCasesResponse> {
    await pause(options?.latencyMs ?? 120);
    if (options?.simulateError) {
      throw new Error('Simulated repository error: unable to fetch case queue from mock adapter.');
    }
    const store = read();
    const searchMap = buildEntitySearchMap(store.cases);
    const items = filterAndSortCases(store.cases, req, searchMap);
    return {
      items,
      total: items.length,
      simulated: true,
    };
  },

  // FastAPI future endpoint: GET /api/v1/cases/{caseId} & GET /api/v1/cases/{caseId}/evidence
  async getCaseDetail(caseId: string): Promise<CaseNormalizedEvidenceBundle> {
    await pause(90);
    const store = read();
    const caseItem = store.cases.find((c) => c.id === caseId);
    if (!caseItem) {
      throw new Error(`Case ${caseId} not found in simulated store.`);
    }

    const accountIds = new Set<string>([caseItem.primary_account_id]);
    for (const lnk of caseItem.entity_links) {
      if (lnk.source_type === 'account') accountIds.add(lnk.source_id);
      if (lnk.target_type === 'account') accountIds.add(lnk.target_id);
    }

    return {
      caseItem,
      customer: CUSTOMERS[caseItem.customer_id],
      accounts: Array.from(accountIds)
        .map((id) => ACCOUNTS[id])
        .filter(Boolean),
      devices: caseItem.device_ids.map((id) => DEVICES[id]).filter(Boolean),
      ips: caseItem.ip_ids.map((id) => IP_ADDRESSES[id]).filter(Boolean),
      counterparties: caseItem.counterparty_ids.map((id) => COUNTERPARTIES[id]).filter(Boolean),
      transactions: TRANSACTIONS.filter((t) => caseItem.transaction_ids.includes(t.id)),
      cashOuts: CASHOUT_EVENTS.filter((co) => caseItem.cashout_ids.includes(co.id)),
      incidentReports: INCIDENT_REPORTS.filter((ir) => caseItem.incident_report_ids.includes(ir.id)),
    };
  },

  // FastAPI future endpoint: POST /api/v1/cases/{caseId}/dispositions
  async submitDisposition(req: SubmitDispositionRequest): Promise<SubmitDispositionResponse> {
    await pause(140);
    const validation = validateDispositionInput(req.action, req.rationale);
    if (!validation.valid) {
      throw new Error(validation.error);
    }

    const store = read();
    const idx = store.cases.findIndex((c) => c.id === req.case_id);
    if (idx === -1) {
      throw new Error(`Case ${req.case_id} not found.`);
    }

    const now = new Date().toISOString();
    const newDisposition: Disposition = {
      id: `DISP-SIM-${crypto.randomUUID()}`,
      case_id: req.case_id,
      action: req.action,
      rationale: req.rationale.trim(),
      actor: req.actor || 'Demo Analyst',
      created_at: now,
      is_simulated: true,
    };

    const existing = store.cases[idx];
    const updatedCase: Case = {
      ...existing,
      status: mapDispositionToCaseStatus(req.action),
      updated_at: now,
      dispositions: [newDisposition, ...existing.dispositions],
    };

    const auditEvent: AuditEvent = {
      id: `AUD-SIM-${crypto.randomUUID()}`,
      timestamp: now,
      actor: req.actor || 'Demo Analyst',
      target_type: 'case',
      target_id: req.case_id,
      action: `Disposition: ${req.action}`,
      rationale: req.rationale.trim(),
      is_simulated: true,
    };

    store.cases[idx] = updatedCase;
    store.audit_events = [auditEvent, ...store.audit_events];
    write(store);

    return { updated_case: updatedCase, audit_event: auditEvent };
  },

  // Record an internal evidence-request decision; this operation never contacts a partner.
  async recordEvidenceRequestAction(
    req: EvidenceRequestActionInput
  ): Promise<EvidenceRequestActionResponse> {
    await pause(140);
    if (!req || typeof req !== 'object') {
      throw new Error('A valid evidence-request decision payload is required.');
    }
    const validation = validateEvidenceRequestActionInput(req.action, req.rationale, req.actor);
    if (!validation.valid) {
      throw new Error(validation.error);
    }

    const store = read();
    const idx = store.cases.findIndex((item) => item.id === req.case_id);
    if (idx === -1) {
      throw new Error(`Case ${req.case_id} not found.`);
    }

    const existing = store.cases[idx];
    const recommendation = buildEvidenceRequestRecommendations(existing)
      .find((item) => item.id === req.recommendation_id);
    if (!recommendation) {
      throw new Error('This evidence recommendation is no longer available for the case.');
    }

    const now = new Date().toISOString();
    const actor = req.actor.trim();
    const rationale = req.rationale.trim();
    const action: EvidenceRequestAction = {
      id: `ERQA-SIM-${crypto.randomUUID()}`,
      case_id: req.case_id,
      recommendation_id: recommendation.id,
      missing_field: recommendation.missing_field,
      provider: recommendation.provider,
      action: req.action,
      rationale,
      actor,
      created_at: now,
      is_simulated: true,
    };
    const updatedCase: Case = {
      ...existing,
      updated_at: now,
      last_activity_at: now,
      evidence_request_actions: [action, ...(existing.evidence_request_actions ?? [])],
    };
    const auditEvent: AuditEvent = {
      id: `AUD-SIM-${crypto.randomUUID()}`,
      timestamp: now,
      actor,
      target_type: 'evidence_request',
      target_id: req.case_id,
      action: `Evidence request ${req.action.toLowerCase()}: ${recommendation.missing_field}`,
      rationale,
      is_simulated: true,
    };

    store.cases[idx] = updatedCase;
    store.audit_events = [auditEvent, ...store.audit_events];
    write(store);
    return { updated_case: updatedCase, action, audit_event: auditEvent };
  },

  // FastAPI future endpoint: GET /api/v1/typology-candidates
  async listCandidates(): Promise<TypologyCandidate[]> {
    await pause(80);
    return read().candidates;
  },

  // FastAPI future endpoint: POST /api/v1/typology-candidates
  async createCandidateDraft(input: {
    title: string;
    description: string;
    conditions: TypologyCandidate['conditions'];
    time_window: string;
    exclusions: string[];
    evidence_requirements: string[];
    rationale: string;
    owner: string;
    source_case_id?: string;
  }): Promise<TypologyCandidate> {
    await pause(120);
    if (input.title.trim().length < 5) {
      throw new Error('Candidate title must be at least 5 characters.');
    }
    const conditionCheck = validateTypologyConditions(input.conditions);
    if (!conditionCheck.valid) throw new Error(conditionCheck.error);
    if (!input.time_window.trim()) throw new Error('A bounded time window is required.');
    if (!input.evidence_requirements.some((item) => item.trim())) {
      throw new Error('Specify at least one evidence requirement.');
    }
    if (input.rationale.trim().length < 10) {
      throw new Error('Provide an investigative rationale (at least 10 characters).');
    }

    const store = read();
    let sourceDispositionId: string | undefined;
    let sourceEvidenceIds: string[] = [];
    let sourcePolicyVersion: string | undefined;
    if (input.source_case_id) {
      const sourceCase = store.cases.find((caseItem) => caseItem.id === input.source_case_id);
      if (!sourceCase) throw new Error(`Source case ${input.source_case_id} was not found.`);
      const latestDisposition = [...sourceCase.dispositions].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (!latestDisposition || !['Confirm', 'Escalate', 'Dismiss'].includes(latestDisposition.action)) {
        throw new Error('Record a final Confirm, Escalate, or Dismiss finding before creating a typology draft from this case.');
      }
      sourceEvidenceIds = sourceCase.evidence_records.map((evidence) => evidence.id);
      if (sourceEvidenceIds.length === 0) throw new Error('The source case has no evidence references to cite.');
      sourceDispositionId = latestDisposition.id;
      const casePolicyAudit = store.audit_events.find((event) =>
        event.target_type === 'case' && event.target_id === sourceCase.id && event.detector_version
      );
      const activePolicy = [...store.candidates]
        .filter((policy) => policy.status === 'Shadow Mode' || policy.status === 'Approved (Demo Only)')
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
      sourcePolicyVersion = casePolicyAudit?.detector_version ?? activePolicy?.version;
      if (!sourcePolicyVersion) {
        throw new Error('No audited detector policy version is available for this case; the draft cannot be attributed safely.');
      }
    }

    const now = new Date().toISOString();
    const nextNum = 210 + store.candidates.length;
    const candidate: TypologyCandidate = {
      id: `CAND-${nextNum}`,
      title: input.title.trim(),
      version: 'v1.0-draft',
      status: 'Draft',
      owner: input.owner.trim() || 'Demo Analyst',
      created_at: now,
      updated_at: now,
      description: input.description.trim(),
      conditions: input.conditions.map((condition) => ({ ...condition })),
      time_window: input.time_window.trim(),
      exclusions: input.exclusions.filter((e) => e.trim().length > 0),
      evidence_requirements: input.evidence_requirements.filter((e) => e.trim().length > 0),
      rationale: input.rationale.trim(),
      source_case_id: input.source_case_id,
      source_disposition_id: sourceDispositionId,
      source_evidence_ids: sourceEvidenceIds,
      source_policy_version: sourcePolicyVersion,
      version_history: [],
      is_simulated: true,
    };
    candidate.version_history.push({
      version: candidate.version,
      timestamp: now,
      actor: candidate.owner,
      policy_snapshot: policySnapshot(candidate),
      summary: input.source_case_id
        ? `Draft created from ${input.source_case_id} disposition ${sourceDispositionId}; cited ${sourceEvidenceIds.length} evidence record(s) and policy ${sourcePolicyVersion}.`
        : 'Draft created via structured Typology Lab form.',
    });

    const auditEvent: AuditEvent = {
      id: `AUD-SIM-${crypto.randomUUID()}`,
      timestamp: now,
      actor: candidate.owner,
      target_type: 'candidate',
      target_id: candidate.id,
      action: 'Draft Candidate Created',
      rationale: candidate.rationale,
      detector_version: candidate.version,
      is_simulated: true,
    };

    store.candidates = [candidate, ...store.candidates];
    store.audit_events = [auditEvent, ...store.audit_events];
    write(store);
    return candidate;
  },

  // FastAPI future endpoint: PUT /api/v1/typology-candidates/{id}
  async updateCandidateDraft(
    candidateId: string,
    updates: Partial<
      Pick<
        TypologyCandidate,
        'title' | 'description' | 'conditions' | 'time_window' | 'exclusions' | 'evidence_requirements' | 'rationale'
      >
    >
  ): Promise<TypologyCandidate> {
    await pause(100);
    const store = read();
    const idx = store.candidates.findIndex((c) => c.id === candidateId);
    if (idx === -1) throw new Error(`Candidate ${candidateId} not found.`);
    const existing = store.candidates[idx];
    if (existing.status !== 'Draft' && existing.status !== 'In Review') {
      throw new Error('Only Draft or In Review candidates can be edited directly.');
    }
    if (updates.title !== undefined && updates.title.trim().length < 5) throw new Error('Candidate title must be at least 5 characters.');
    if (updates.conditions !== undefined) {
      const conditionCheck = validateTypologyConditions(updates.conditions);
      if (!conditionCheck.valid) throw new Error(conditionCheck.error);
    }
    if (updates.time_window !== undefined && !updates.time_window.trim()) throw new Error('A bounded time window is required.');
    if (updates.evidence_requirements !== undefined && updates.evidence_requirements.every((item) => !item.trim())) {
      throw new Error('Specify at least one evidence requirement.');
    }

    const now = new Date().toISOString();
    const nextVersionNum = existing.version_history.length + 1;
    const nextVersion = `v1.${nextVersionNum}-draft`;
    const historyWithCurrentSnapshot = existing.version_history.some((entry) => entry.version === existing.version)
      ? existing.version_history.map((entry) =>
          entry.version === existing.version && !entry.policy_snapshot
            ? { ...entry, policy_snapshot: policySnapshot(existing) }
            : entry
        )
      : [
          ...existing.version_history,
          {
            version: existing.version,
            timestamp: existing.updated_at,
            actor: existing.reviewer ?? existing.owner,
            policy_snapshot: policySnapshot(existing),
            summary: 'Legacy policy snapshot captured before the first versioned edit.',
          },
        ];
    const updated: TypologyCandidate = {
      ...existing,
      ...updates,
      conditions: updates.conditions?.map((condition) => ({ ...condition })) ?? existing.conditions,
      exclusions: updates.exclusions ? [...updates.exclusions] : existing.exclusions,
      evidence_requirements: updates.evidence_requirements ? [...updates.evidence_requirements] : existing.evidence_requirements,
      version: nextVersion,
      updated_at: now,
      version_history: [
        ...historyWithCurrentSnapshot,
        {
          version: nextVersion,
          timestamp: now,
          actor: 'Demo Analyst',
          previous_conditions: existing.conditions.map((condition) => ({ ...condition })),
          previous_version: existing.version,
          summary: 'Updated structured conditions or exclusions in Draft.',
        },
      ],
    };
    updated.version_history[updated.version_history.length - 1].policy_snapshot = policySnapshot(updated);

    store.audit_events.unshift({
      id: crypto.randomUUID(), timestamp: now, target_type: 'candidate', target_id: candidateId,
      actor: 'Demo Analyst', action: 'Draft revised', rationale: updated.rationale,
      detector_version: nextVersion, is_simulated: true
    });
    store.candidates[idx] = updated;
    write(store);
    return updated;
  },

  // FastAPI future endpoint: POST /api/v1/typology-candidates/{id}/transition
  async transitionCandidateStatus(input: {
    candidate_id: string;
    next_status: TypologyStatus;
    reviewer: string;
    rationale: string;
    actor: string;
  }): Promise<TypologyCandidate> {
    await pause(140);
    const store = read();
    const idx = store.candidates.findIndex((c) => c.id === input.candidate_id);
    if (idx === -1) throw new Error(`Candidate ${input.candidate_id} not found.`);
    const existing = store.candidates[idx];
    if (input.next_status === 'Shadow Mode' && existing.status !== 'In Review') {
      throw new Error('A candidate must be submitted for review before entering Shadow Mode.');
    }
    if (input.next_status === 'Approved (Demo Only)' && existing.status !== 'Shadow Mode') {
      throw new Error('Only a shadow-tested candidate can be approved.');
    }
    if (input.next_status === 'Rolled Back' && existing.status !== 'Approved (Demo Only)') {
      throw new Error('Only an approved policy can be rolled back.');
    }

    let approvalRun: ReplayRun | undefined;
    const rollbackRun = input.next_status === 'Rolled Back'
      ? store.replay_runs.find((run) => run.candidate_detector_id === existing.id)
      : undefined;
    if (input.next_status === 'Approved (Demo Only)') {
      approvalRun = store.replay_runs.find((run) =>
        run.candidate_detector_id === existing.id &&
        run.candidate_version === existing.version &&
        run.temporal_comparison
      );
      if (!approvalRun?.temporal_comparison?.gate.passed) {
        const reasons = approvalRun?.temporal_comparison?.gate.reasons ?? [
          'No held-out temporal comparison exists for the current policy version.',
        ];
        throw new Error(`Promotion blocked: ${reasons.join(' ')}`);
      }
    }

    if (
      input.next_status === 'In Review' ||
      input.next_status === 'Approved (Demo Only)' ||
      input.next_status === 'Shadow Mode'
    ) {
      const check = validateCandidateSubmission(existing, input.reviewer, input.rationale);
      if (!check.valid) throw new Error(check.error);
    } else if (input.rationale.trim().length < 8) {
      throw new Error('A rationale (at least 8 characters) is required for status transitions.');
    }

    const now = new Date().toISOString();
    const statusSuffix =
      input.next_status === 'Shadow Mode'
        ? 'shadow'
        : input.next_status === 'Approved (Demo Only)'
          ? 'approved-demo'
          : input.next_status.toLowerCase().replace(/[^a-z]+/g, '-');
    const nextVersion = `v${existing.version_history.length + 1}.0-${statusSuffix}`;
    const previousSnapshot = input.next_status === 'Rolled Back'
      ? ([...existing.version_history].reverse().find((entry) => entry.version !== existing.version && entry.policy_snapshot)?.policy_snapshot
        ?? policySnapshot(existing))
      : undefined;
    const historyWithCurrentSnapshot = existing.version_history.some((entry) => entry.version === existing.version)
      ? existing.version_history.map((entry) =>
          entry.version === existing.version && !entry.policy_snapshot
            ? { ...entry, policy_snapshot: policySnapshot(existing) }
            : entry
        )
      : [
          ...existing.version_history,
          {
            version: existing.version,
            timestamp: existing.updated_at,
            actor: existing.reviewer ?? existing.owner,
            policy_snapshot: policySnapshot(existing),
            summary: 'Legacy policy snapshot captured before the first versioned transition.',
          },
        ];
    const restoredPolicy = previousSnapshot ? {
      title: previousSnapshot.title,
      description: previousSnapshot.description,
      conditions: previousSnapshot.conditions.map((condition) => ({ ...condition })),
      time_window: previousSnapshot.time_window,
      exclusions: [...previousSnapshot.exclusions],
      evidence_requirements: [...previousSnapshot.evidence_requirements],
    } : {};
    const updated: TypologyCandidate = {
      ...existing,
      ...restoredPolicy,
      status: input.next_status,
      reviewer: input.reviewer.trim() || existing.reviewer,
      rationale: input.rationale.trim(),
      version: nextVersion,
      updated_at: now,
      version_history: [
        ...historyWithCurrentSnapshot,
        {
          version: nextVersion,
          timestamp: now,
          actor: input.actor || input.reviewer || 'Demo Reviewer',
          rollback_from_version: previousSnapshot?.version,
          policy_snapshot: undefined,
          summary: input.next_status === 'Rolled Back'
            ? `Rolled back to ${previousSnapshot?.version ?? 'the last available policy state'}: ${input.rationale.trim()}`
            : `Transitioned to ${input.next_status}: ${input.rationale.trim()}`,
        },
      ],
    };
    updated.version_history[updated.version_history.length - 1].policy_snapshot = policySnapshot(updated);

    const auditEvent: AuditEvent = {
      id: `AUD-SIM-${crypto.randomUUID()}`,
      timestamp: now,
      actor: input.actor || 'Demo Reviewer',
      target_type: 'candidate',
      target_id: existing.id,
      action: `Candidate Status -> ${input.next_status}`,
      rationale: input.next_status === 'Approved (Demo Only)' && approvalRun
        ? `${input.rationale.trim()} Approved against held-out replay ${approvalRun.id}; label coverage ${approvalRun.temporal_comparison?.label_coverage_pct}% and fixed review budget ${approvalRun.temporal_comparison?.review_budget}.`
        : input.next_status === 'Rolled Back' && rollbackRun
          ? `${input.rationale.trim()} Historical replay ${rollbackRun.id} is retained unchanged.`
          : input.rationale.trim(),
      detector_version: nextVersion,
      related_replay_id: approvalRun?.id ?? rollbackRun?.id,
      is_simulated: true,
    };

    store.candidates[idx] = updated;
    store.audit_events = [auditEvent, ...store.audit_events];
    write(store);
    return updated;
  },

  // FastAPI future endpoint: POST /api/v1/replays
  async startReplay(req: StartReplayRequest): Promise<ReplayRun> {
    await pause(250);
    const store = read();
    const baseline = store.candidates.find((c) => c.id === req.baseline_detector_id);
    const candidate = store.candidates.find((c) => c.id === req.candidate_detector_id);
    const windowFixture = REPLAY_WINDOWS.find((w) => w.id === req.window_id);

    if (!baseline || !candidate || !windowFixture) {
      throw new Error('Invalid baseline, candidate, or replay window selection.');
    }

    const allCasesByScenario: Record<DemoScenarioId, Case> = {
      'victim-to-cashout': buildCaseForScenario('victim-to-cashout'),
      'benign-lookalike': buildCaseForScenario('benign-lookalike'),
      'shared-ip-noise': buildCaseForScenario('shared-ip-noise'),
      'delayed-incident-report': buildCaseForScenario('delayed-incident-report'),
      'split-fanout-path': buildCaseForScenario('split-fanout-path'),
    };

    // Use persisted dispositions for evaluation labels, but never feed them to detector features.
    for (const storedCase of store.cases) {
      allCasesByScenario[storedCase.scenario_id] = storedCase;
    }
    const baselineMetrics = computeDetectorMetricsForWindow(baseline, windowFixture, allCasesByScenario);
    const candidateMetrics = computeDetectorMetricsForWindow(candidate, windowFixture, allCasesByScenario);
    const temporalComparison = evaluateTemporalComparison(Object.values(allCasesByScenario), baseline, candidate);
    const baselinePolicy = policySnapshot(baseline);
    const candidatePolicy = policySnapshot(candidate);
    const now = new Date().toISOString();

    const replayRun: ReplayRun = {
      id: `REP-SIM-${crypto.randomUUID()}`,
      baseline_detector_id: baseline.id,
      candidate_detector_id: candidate.id,
      baseline_version: baseline.version,
      candidate_version: candidate.version,
      baseline_policy: baselinePolicy,
      candidate_policy: candidatePolicy,
      temporal_comparison: temporalComparison,
      window_id: windowFixture.id,
      ran_at: now,
      status: 'Completed (Shadow Mode)',
      baseline_metrics: baselineMetrics,
      candidate_metrics: candidateMetrics,
      notes: [
        'Versions: ' + baseline.version + ' / ' + candidate.version,
        'Baseline matches: ' + (baselineMetrics.matched_case_ids?.join(', ') || 'none'),
        'Candidate matches: ' + (candidateMetrics.matched_case_ids?.join(', ') || 'none'),
        `Held-out temporal comparison: ${temporalComparison.candidate.positive_yield}/${temporalComparison.review_budget} positive yield; label coverage ${temporalComparison.label_coverage_pct}%; gate ${temporalComparison.gate.passed ? 'passed' : 'blocked'}.`,
        'Candidate remains in Shadow Mode; replay never executes enforcement or live payment actions.',
      ],
      is_simulated: true,
    };

    // Update candidate's last_replay_summary
    const candIdx = store.candidates.findIndex((c) => c.id === candidate.id);
    if (candIdx !== -1) {
      store.candidates[candIdx] = {
        ...store.candidates[candIdx],
        last_replay_summary: `${candidateMetrics.scenario_cases_surfaced} surfaced, ${candidateMetrics.false_alerts_benign} benign alerts in ${windowFixture.id}`,
      };
    }

    const auditEvent: AuditEvent = {
      id: `AUD-SIM-${crypto.randomUUID()}`,
      timestamp: now,
      actor: 'Demo Analyst',
      target_type: 'replay',
      target_id: replayRun.id,
      action: `Shadow Replay: ${candidate.id} vs ${baseline.id}`,
      rationale: `Evaluated against ${windowFixture.label}. Surfaced ${candidateMetrics.scenario_cases_surfaced} case(s), ${candidateMetrics.false_alerts_benign} benign alert(s).`,
      detector_version: candidate.version,
      is_simulated: true,
    };

    store.replay_runs = [replayRun, ...store.replay_runs];
    store.audit_events = [auditEvent, ...store.audit_events];
    write(store);

    return replayRun;
  },

  async listReplayRuns(): Promise<ReplayRun[]> {
    await pause(60);
    return read().replay_runs;
  },

  // FastAPI future endpoint: GET /api/v1/audit-events
  async listAuditEvents(): Promise<AuditEvent[]> {
    await pause(70);
    return read().audit_events;
  },

  // FastAPI future endpoint: POST /api/v1/simulator/scenarios/{scenarioId}/run
  async runDemoScenario(scenarioId: DemoScenarioId): Promise<{
    store: ScrnStoreState;
    caseItem: Case;
  }> {
    await pause(180);
    const store = read();
    const scenarioCase = buildCaseForScenario(scenarioId);
    const scenarioLogs = buildEventLogForScenario(scenarioId);
    const now = new Date().toISOString();

    const existingIdx = store.cases.findIndex((c) => c.id === scenarioCase.id);
    if (existingIdx === -1) {
      store.cases = [scenarioCase, ...store.cases];
    } else {
      // Refresh case timestamps while keeping existing analyst dispositions if present
      store.cases[existingIdx] = {
        ...scenarioCase,
        status: store.cases[existingIdx].dispositions.length > 0 ? store.cases[existingIdx].status : 'Open',
        dispositions: store.cases[existingIdx].dispositions,
      };
    }

    if (!store.active_scenarios.includes(scenarioId)) {
      store.active_scenarios = [scenarioId, ...store.active_scenarios];
    }

    // Merge event log items deterministically without duplicates
    const existingLogIds = new Set(store.simulated_event_log.map((l) => l.id));
    const newLogs = scenarioLogs.filter((l) => !existingLogIds.has(l.id));
    store.simulated_event_log = [...newLogs, ...store.simulated_event_log];

    const auditEvent: AuditEvent = {
      id: `AUD-SIM-${crypto.randomUUID()}`,
      timestamp: now,
      actor: 'Demo Simulator',
      target_type: 'simulator',
      target_id: scenarioCase.id,
      action: `Scenario Executed: ${scenarioId}`,
      rationale: `Generated deterministic synthetic events and assembled ${scenarioCase.id} for review.`,
      is_simulated: true,
    };

    store.audit_events = [auditEvent, ...store.audit_events];
    write(store);

    return { store, caseItem: store.cases.find((c) => c.id === scenarioCase.id) ?? scenarioCase };
  },

  // FastAPI future endpoint: POST /api/v1/simulator/reset
  async resetDemoState(): Promise<ScrnStoreState> {
    await pause(120);
    const seeded = createInitialSeedState();
    const now = new Date().toISOString();
    seeded.last_reset_at = now;
    seeded.audit_events = [
      {
        id: `AUD-SIM-RESET-${Date.now().toString().slice(-5)}`,
        timestamp: now,
        actor: 'Demo Analyst',
        target_type: 'simulator',
        target_id: 'SCRN-DEMO-STATE',
        action: 'Demo State Reset',
        rationale: 'Restored synthetic baseline cases, typology candidates, and event stream.',
        is_simulated: true,
      },
      ...seeded.audit_events,
    ];
    write(seeded);
    return seeded;
  },

  getSnapshotSync(): ScrnStoreState {
    return read();
  },
};
}
