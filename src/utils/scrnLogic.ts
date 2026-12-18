import { caseFeatures, EVALUATION_GROUND_TRUTH } from '../data/mockScenarios.ts';
import type {
  Case,
  CaseStatus,
  CashOutEvent,
  DemoScenarioId,
  DispositionAction,
  EvidenceRecord,
  EvidenceRequestActionKind,
  IncidentReport,
  ListCasesRequest,
  ReplayMetrics,
  ReplayWindowFixture,
  ReviewPriority,
  Transaction,
  TypologyCandidate,
  TemporalComparison,
  TemporalPolicyMetrics,
} from '../types/scrn';

export function formatInrMinor(amountMinor: number, includeDemoSuffix = false): string {
  const rupees = amountMinor / 100;
  const formatted = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
  return includeDemoSuffix ? `${formatted} (Demo)` : formatted;
}

export function formatUtcToLocal(
  utcIso: string,
  timeZone?: string
): { localLabel: string; utcLabel: string; tzLabel: string } {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) {
    return { localLabel: utcIso, utcLabel: utcIso, tzLabel: 'UTC' };
  }

  const resolvedTz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const localLabel = new Intl.DateTimeFormat('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: resolvedTz,
  }).format(date);

  const tzParts = new Intl.DateTimeFormat('en-US', {
    timeZone: resolvedTz,
    timeZoneName: 'short',
  }).formatToParts(date);
  const tzLabel = tzParts.find((p) => p.type === 'timeZoneName')?.value ?? resolvedTz;

  const utcLabel = date.toISOString().replace('T', ' ').replace('.000Z', ' UTC');

  return { localLabel, utcLabel, tzLabel };
}

export function buildCaseSummaryTemplate(
  caseItem: Case,
  customerLabel: string,
  primaryAccountLabel: string,
  transactions: Transaction[],
  cashOuts: CashOutEvent[],
  reports: IncidentReport[]
): string {
  const txCount = transactions.length;
  const crossInstCount = transactions.filter((t) => t.is_cross_institution).length;
  const amountText = formatInrMinor(caseItem.total_flagged_amount_minor);
  const cashOutPart =
    cashOuts.length > 0
      ? `A downstream ${cashOuts[0].channel.toLowerCase()} (${cashOuts[0].status.toLowerCase()}) of ${formatInrMinor(cashOuts[0].amount_minor)} was logged.`
      : 'No downstream cash-out event has been observed.';
  const reportPart =
    reports.length > 0
      ? `An incident report arrived ${reports[0].delay_minutes} minutes after the initial event.`
      : 'No customer incident report is attached at this time.';

  return `Deterministic summary (simulated data): ${customerLabel} (${primaryAccountLabel}) initiated ${amountText} across ${txCount} linked synthetic transaction(s) (${crossInstCount} cross-institution). ${cashOutPart} ${reportPart} Review priority (${caseItem.review_priority}) reflects connected behavioral signals and does not constitute proof of fraud.`;
}

export interface OverviewMetrics {
  openDemoCases: number;
  urgentReviewCases: number;
  candidatesInReview: number;
  simulatedEventsProcessed: number;
}

export function computeOverviewMetrics(
  cases: Case[],
  candidates: TypologyCandidate[],
  processedEventsCount: number
): OverviewMetrics {
  const openDemoCases = cases.filter(
    (c) => c.status === 'Open' || c.status === 'More Info Requested' || c.status === 'Escalated'
  ).length;
  const urgentReviewCases = cases.filter(
    (c) => c.review_priority === 'Urgent Review' && c.status !== 'Dismissed'
  ).length;
  const candidatesInReview = candidates.filter(
    (cand) => cand.status === 'In Review' || cand.status === 'Shadow Mode'
  ).length;

  return {
    openDemoCases,
    urgentReviewCases,
    candidatesInReview,
    simulatedEventsProcessed: processedEventsCount,
  };
}

const PRIORITY_RANK: Record<ReviewPriority, number> = {
  'Urgent Review': 3,
  'Elevated Review': 2,
  'Standard Review': 1,
};

export function filterAndSortCases(
  cases: Case[],
  req: ListCasesRequest,
  entitySearchMap: Record<string, string>
): Case[] {
  const query = (req.query ?? '').trim().toLowerCase();

  const filtered = cases.filter((c) => {
    if (req.priority && req.priority !== 'All' && c.review_priority !== req.priority) {
      return false;
    }
    if (req.status && req.status !== 'All' && c.status !== req.status) {
      return false;
    }
    if (
      req.institution_id &&
      req.institution_id !== 'All' &&
      !c.involved_institution_ids.includes(req.institution_id)
    ) {
      return false;
    }
    if (
      req.event_type &&
      req.event_type !== 'All' &&
      !c.event_types.includes(req.event_type as Case['event_types'][number])
    ) {
      return false;
    }
    if (query.length > 0) {
      const searchable = [
        c.id,
        c.title,
        c.customer_id,
        c.primary_account_id,
        entitySearchMap[c.id] ?? '',
        ...c.top_evidence_reasons,
      ]
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(query)) {
        return false;
      }
    }
    return true;
  });

  const sortBy = req.sort_by ?? 'priority';
  return [...filtered].sort((a, b) => {
    if (sortBy === 'priority') {
      const rankDiff = PRIORITY_RANK[b.review_priority] - PRIORITY_RANK[a.review_priority];
      if (rankDiff !== 0) return rankDiff;
    }
    return b.last_activity_at.localeCompare(a.last_activity_at);
  });
}

export function mapDispositionToCaseStatus(action: DispositionAction): CaseStatus {
  switch (action) {
    case 'Confirm':
      return 'Confirmed';
    case 'Escalate':
      return 'Escalated';
    case 'Dismiss':
      return 'Dismissed';
    case 'Need more information':
      return 'More Info Requested';
  }
}

export function validateDispositionInput(
  action: DispositionAction | null,
  rationale: string
): { valid: boolean; error?: string } {
  if (!action) {
    return { valid: false, error: 'Select a disposition action before saving.' };
  }
  const trimmed = rationale.trim();
  if (trimmed.length < 8) {
    return {
      valid: false,
      error: 'A clear investigative rationale (at least 8 characters) is required before saving a disposition.',
    };
  }
  return { valid: true };
}


export interface EvidenceRequestRecommendation {
  id: string;
  catalog_id: string;
  case_id: string;
  rank: number;
  priority_score: number;
  missing_field: string;
  provider: string;
  expected_delay: string;
  estimated_cost: string;
  uncertainty: string;
  assumptions: string[];
  potential_decision_effect: string;
  rationale: string;
  evidence_context_ids: string[];
}

interface EvidenceRequestCatalogEntry {
  catalog_id: string;
  priority_score: number;
  missing_field: string;
  provider: string;
  expected_delay: string;
  estimated_cost: string;
  uncertainty: string;
  assumptions: string[];
  potential_decision_effect: string;
  rationale: string;
  match: (caseItem: Case, gaps: EvidenceRecord[]) => EvidenceRecord[];
}

function matchingGaps(gaps: EvidenceRecord[], pattern: RegExp): EvidenceRecord[] {
  return gaps.filter((record) => pattern.test(`${record.title} ${record.detail}`));
}

function hasAvailableEvidence(caseItem: Case, pattern: RegExp): boolean {
  return caseItem.evidence_records.some(
    (record) =>
      (record.category === 'observed' || record.category === 'derived') &&
      pattern.test(`${record.title} ${record.detail}`)
  );
}

const EVIDENCE_REQUEST_CATALOG: EvidenceRequestCatalogEntry[] = [
  {
    catalog_id: 'beneficiary-ownership',
    priority_score: 100,
    missing_field: 'Beneficiary account-holder verification, KYC status, and account-opening provenance',
    provider: 'Receiving institution’s account-servicing / KYC operations team',
    expected_delay: '1–3 business days (planning range; not a service commitment)',
    estimated_cost: 'High · approximately 1–3 analyst hours plus provider review; not monetized',
    uncertainty: 'High · the receiving institution controls the record and may be unable or unauthorized to disclose some fields.',
    assumptions: [
      'The case contains a valid receiving-account reference that the provider can resolve.',
      'The institution has an approved process and lawful basis for the requested disclosure.',
      'A returned identity or KYC field is corroborative context, not proof of fraud or account control.',
    ],
    potential_decision_effect: 'A verified ownership mismatch or recent account-opening pattern may support continued escalation; a consistent, established relationship may reduce concern. The response does not determine a disposition by itself.',
    rationale: 'The case explicitly marks beneficiary ownership or KYC evidence as unavailable.',
    match: (_caseItem, gaps) => matchingGaps(gaps, /beneficiar|\bkyc\b|account.?holder|ownership/i),
  },
  {
    catalog_id: 'cashout-terminal',
    priority_score: 95,
    missing_field: 'ATM / cash-out terminal reference, completion or decline code, and terminal trace',
    provider: 'Institution operating the terminal or its ATM-acquiring / cash-operations team',
    expected_delay: '2–8 hours (planning range; not a service commitment)',
    estimated_cost: 'Medium · approximately 45–90 analyst minutes plus provider handling; not monetized',
    uncertainty: 'High · terminal ownership, retention windows, and the scope of available trace data are institution-specific.',
    assumptions: [
      'The observed cash-out event can be matched using its event time, amount, and masked account reference.',
      'The provider retains a terminal trace and is permitted to return the requested status fields.',
      'CCTV or physical-location records may be unavailable even when a transaction trace exists.',
    ],
    potential_decision_effect: 'A confirmed completion, decline, or mismatch may change the urgency and next review step; it cannot establish who physically used the terminal.',
    rationale: 'The case trail identifies missing ATM, terminal, CCTV, withdrawal, or cash-out telemetry.',
    match: (_caseItem, gaps) => matchingGaps(gaps, /atm|terminal|cctv|cash.?out|withdrawal/i),
  },
  {
    catalog_id: 'device-session',
    priority_score: 90,
    missing_field: 'Device enrollment timestamp, authentication method, and session-level security events',
    provider: 'Customer’s issuing institution / digital-channel security operations team',
    expected_delay: '30–90 minutes (planning range; not a service commitment)',
    estimated_cost: 'Low–moderate · approximately 30–60 analyst minutes; not monetized',
    uncertainty: 'Medium–high · device fingerprints can be shared or probabilistic, and raw telemetry may be restricted.',
    assumptions: [
      'The institution can correlate the session with the case’s masked customer or account reference.',
      'The requested fields are available in the institution’s retention window.',
      'A familiar device does not rule out social engineering or an authorized-push scam.',
    ],
    potential_decision_effect: 'A new enrollment or unusual authentication path may justify further review; a known session may weaken a device-compromise hypothesis without resolving the underlying payment dispute.',
    rationale: 'Device, session, authentication, or security telemetry is explicitly marked unavailable.',
    match: (_caseItem, gaps) => matchingGaps(gaps, /device|session|authenticat|security event|enrollment/i),
  },
  {
    catalog_id: 'recipient-ledger',
    priority_score: 85,
    missing_field: 'Receiving-account ledger entries for a bounded interval, including event and receipt timestamps',
    provider: 'Receiving institution’s fraud-operations / transaction-monitoring team',
    expected_delay: '1–4 hours (planning range; not a service commitment)',
    estimated_cost: 'Medium–high · approximately 1–2 analyst hours plus provider investigation; not monetized',
    uncertainty: 'High · visibility, authorization, and response scope vary by institution; a partial response must not be treated as a complete statement.',
    assumptions: [
      'A cross-institution recipient is present in the trail.',
      'The requested interval is bounded around the incoming transfer and is justified by the case facts.',
      'Any response carries its source and receipt time and is not silently merged with the home-bank ledger.',
    ],
    potential_decision_effect: 'A newly observed onward transfer can strengthen a pass-through hypothesis; no matching activity or an explained settlement can weaken it. Missing records remain unknown, not negative evidence.',
    rationale: 'A cross-institution onward-transfer case has no observed recipient-side ledger or forwarding record.',
    match: (caseItem, _gaps) => {
      const crossInstitution = caseItem.involved_institution_ids.length > 1;
      const hasOnwardRecord = hasAvailableEvidence(caseItem, /onward|forward(?:ed|ing)?|recipient.side.*ledger/i);
      return crossInstitution && caseItem.event_types.includes('Onward Transfer') && !hasOnwardRecord
        ? caseItem.evidence_records.filter((record) => record.category === 'hypothesis' || record.category === 'unavailable')
        : [];
    },
  },
  {
    catalog_id: 'merchant-settlement',
    priority_score: 80,
    missing_field: 'Merchant settlement batch, invoice / booking reference, and reversal or return status',
    provider: 'Merchant’s acquiring bank or payment aggregator',
    expected_delay: '1–2 business days (planning range; not a service commitment)',
    estimated_cost: 'High · approximately 1–3 analyst hours plus merchant / acquirer coordination; not monetized',
    uncertainty: 'High · settlement references may sit outside the case institution and may not be available for every merchant.',
    assumptions: [
      'A merchant, clinic, hospital, or recurring settlement counterexample is present.',
      'The merchant or its acquirer can locate a matching batch and provide a permitted summary.',
      'A settlement explanation should be assessed against transaction-level evidence and reversals.',
    ],
    potential_decision_effect: 'A reconciled legitimate settlement may reduce suspicion or support dismissal; an unexplained batch gap may justify continued review. Neither outcome is automatic.',
    rationale: 'Existing counterevidence points to a merchant or recurring settlement explanation, but supporting reconciliation is not attached.',
    match: (caseItem, _gaps) => {
      const counterevidence = caseItem.evidence_records.filter(
        (record) => record.category === 'counterevidence' && /clinic|merchant|settlement|hospital/i.test(`${record.title} ${record.detail}`)
      );
      return counterevidence.length > 0 && !hasAvailableEvidence(caseItem, /settlement batch|invoice|reconciliation/i)
        ? counterevidence
        : [];
    },
  },
  {
    catalog_id: 'incident-context',
    priority_score: 70,
    missing_field: 'Customer’s incident narrative, report-received timestamp, and reported payment reference',
    provider: 'Customer-care or branch-operations team at the reporting institution',
    expected_delay: 'Same day (planning range; depends on contact and case queue)',
    estimated_cost: 'Low · approximately 15–30 analyst minutes; not monetized',
    uncertainty: 'Medium · a customer narrative can be incomplete or retrospective and must be separated from system-generated payment facts.',
    assumptions: [
      'The customer can be contacted through an approved channel or a branch record exists.',
      'The report can be linked to the payment without collecting unrelated personal data.',
      'Reported event time and received time are recorded separately.',
    ],
    potential_decision_effect: 'A clarified report may change the investigative hypothesis or payment linkage; it is not independent confirmation that a transaction was unauthorized.',
    rationale: 'No incident report or customer-reported context is attached to this case.',
    match: (caseItem, _gaps) => {
      const hasReport = caseItem.incident_report_ids.length > 0 ||
        hasAvailableEvidence(caseItem, /incident report|customer report|dispute narrative/i);
      return hasReport ? [] : caseItem.evidence_records
        .filter((record) => record.category === 'observed')
        .slice(0, 1);
    },
  },
];

export function buildEvidenceRequestRecommendations(caseItem: Case): EvidenceRequestRecommendation[] {
  const gaps = caseItem.evidence_records.filter((record) => record.category === 'unavailable');
  return EVIDENCE_REQUEST_CATALOG
    .map((entry) => {
      const context = entry.match(caseItem, gaps);
      if (context.length === 0) return null;
      return {
        id: `${caseItem.id}:${entry.catalog_id}`,
        catalog_id: entry.catalog_id,
        case_id: caseItem.id,
        rank: 0,
        priority_score: entry.priority_score,
        missing_field: entry.missing_field,
        provider: entry.provider,
        expected_delay: entry.expected_delay,
        estimated_cost: entry.estimated_cost,
        uncertainty: entry.uncertainty,
        assumptions: entry.assumptions,
        potential_decision_effect: entry.potential_decision_effect,
        rationale: entry.rationale,
        evidence_context_ids: context.map((record) => record.id),
      } satisfies EvidenceRequestRecommendation;
    })
    .filter((option): option is EvidenceRequestRecommendation => option !== null)
    .sort((a, b) => b.priority_score - a.priority_score || a.catalog_id.localeCompare(b.catalog_id))
    .map((option, index) => ({ ...option, rank: index + 1 }));
}

export function validateEvidenceRequestActionInput(
  action: EvidenceRequestActionKind,
  rationale: string,
  actor: string
): { valid: boolean; error?: string } {
  if (!(['Choose', 'Defer', 'Reject'] as string[]).includes(action)) {
    return { valid: false, error: 'Select Choose, Defer, or Reject.' };
  }
  if (typeof rationale !== 'string' || rationale.trim().length < 8 || rationale.length > 2000) {
    return { valid: false, error: 'Provide a rationale between 8 and 2,000 characters.' };
  }
  if (typeof actor !== 'string' || actor.trim().length < 3 || actor.trim().length > 80) {
    return { valid: false, error: 'Enter an analyst label between 3 and 80 characters.' };
  }
  return { valid: true };
}

export interface EvidenceRequestHoldoutScenario {
  id: string;
  caseItem: Case;
  expected_recommendation_id: string;
  decision_before: string;
  decision_after_response: string;
}

export interface EvidenceRequestHoldoutResult {
  scenario_id: string;
  top_recommendation_id: string | null;
  recommendation_matched: boolean;
  decision_changed: boolean;
}

export interface EvidenceRequestHoldoutSummary {
  evaluated_scenarios: number;
  top1_matches: number;
  top1_match_pct: number;
  top1_decision_changes: number;
  top1_decision_change_pct: number;
  results: EvidenceRequestHoldoutResult[];
}

/** Scores labelled synthetic hold-outs; labels are not practitioner or production outcomes. */
export function evaluateEvidenceRequestHoldout(
  scenarios: EvidenceRequestHoldoutScenario[]
): EvidenceRequestHoldoutSummary {
  const results = scenarios.map((scenario) => {
    const top = buildEvidenceRequestRecommendations(scenario.caseItem)[0];
    return {
      scenario_id: scenario.id,
      top_recommendation_id: top?.catalog_id ?? null,
      recommendation_matched: top?.catalog_id === scenario.expected_recommendation_id,
      decision_changed: scenario.decision_before !== scenario.decision_after_response,
    };
  });
  const matches = results.filter((result) => result.recommendation_matched).length;
  const changes = results.filter((result) => result.recommendation_matched && result.decision_changed).length;
  const percentage = (numerator: number, denominator: number) =>
    denominator === 0 ? 0 : Math.round((numerator / denominator) * 1000) / 10;
  return {
    evaluated_scenarios: scenarios.length,
    top1_matches: matches,
    top1_match_pct: percentage(matches, scenarios.length),
    top1_decision_changes: changes,
    top1_decision_change_pct: percentage(changes, matches),
    results,
  };
}

const ALLOWED_CONDITION_FIELDS = new Set([
  'amount_minor',
  'amount_vs_90d_median',
  'recipient_prior_tx_count',
  'device_age_hours',
  'recipient_onward_ratio_30m',
  'prior_recipient_onward_ratio_60m',
  'incident_report_delay_hours',
  'fanout_branch_count',
  'downstream_cashout_or_device_link',
]);
const ALLOWED_CONDITION_OPERATORS = new Set(['>=', '<=', '==', 'Present within']);

export function validateTypologyConditions(
  conditions: TypologyCandidate['conditions']
): { valid: boolean; error?: string } {
  if (!Array.isArray(conditions) || conditions.length === 0) {
    return { valid: false, error: 'At least one structured condition is required.' };
  }
  for (const condition of conditions) {
    if (!condition || !ALLOWED_CONDITION_FIELDS.has(condition.field)) {
      return { valid: false, error: 'A condition uses an unsupported detection feature.' };
    }
    if (!ALLOWED_CONDITION_OPERATORS.has(condition.operator)) {
      return { valid: false, error: 'A condition uses an unsupported comparison operator.' };
    }
    const threshold = typeof condition.value === 'string'
      ? condition.field === 'downstream_cashout_or_device_link' && condition.value.startsWith('Present')
        ? condition.value.match(/[0-9]+(?:[.][0-9]+)?/)
        : condition.value.match(/^-?[0-9]+(?:[.][0-9]+)?/)
      : null;
    if (!threshold || !Number.isFinite(Number(threshold[0])) || Number(threshold[0]) < 0) {
      return { valid: false, error: 'Each condition requires a non-negative numeric threshold.' };
    }
  }
  return { valid: true };
}

export function validateCandidateSubmission(
  candidate: Pick<TypologyCandidate, 'title' | 'conditions' | 'time_window' | 'evidence_requirements'>,
  reviewer: string,
  rationale: string
): { valid: boolean; error?: string } {
  if (candidate.title.trim().length < 5) {
    return { valid: false, error: 'Candidate title must be at least 5 characters.' };
  }
  const conditionCheck = validateTypologyConditions(candidate.conditions);
  if (!conditionCheck.valid) return conditionCheck;
  if (candidate.time_window.trim().length === 0) {
    return { valid: false, error: 'A bounded time window is required.' };
  }
  if (candidate.evidence_requirements.length === 0) {
    return { valid: false, error: 'Specify at least one required evidence item.' };
  }
  if (reviewer.trim().length < 3) {
    return { valid: false, error: 'A designated human reviewer is required before submitting for review.' };
  }
  if (rationale.trim().length < 10) {
    return {
      valid: false,
      error: 'Provide a clear rationale (at least 10 characters) explaining why this pattern is proposed.',
    };
  }
  return { valid: true };
}

export const MINIMUM_LABEL_COVERAGE_PCT = 80;

function policyMatchesCase(detector: TypologyCandidate, caseItem: Case): boolean {
  // Detection features are computed without consulting analyst dispositions or evaluation labels.
  let values: Record<string, number | undefined>;
  try {
    values = caseFeatures(caseItem).values;
  } catch {
    return false;
  }
  return detector.conditions.length > 0 && detector.conditions.every((rule) => {
    const actual = values[rule.field];
    const threshold = rule.value.match(/-?[0-9]+(?:[.][0-9]+)?/);
    if (actual == null || !threshold) return false;
    const value = Number(threshold[0]);
    if (!Number.isFinite(value)) return false;
    if (
      rule.operator === 'Present within' ||
      (rule.field === 'downstream_cashout_or_device_link' && rule.value.startsWith('Present'))
    ) return actual >= 0 && actual <= value;
    if (rule.operator === '>=') return actual >= value;
    if (rule.operator === '<=') return actual <= value;
    return rule.operator === '==' && actual === value;
  });
}

function latestCaseLabel(caseItem: Case): boolean | null {
  const latest = [...caseItem.dispositions].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!latest) return null;
  if (latest.action === 'Confirm' || latest.action === 'Escalate') return true;
  if (latest.action === 'Dismiss') return false;
  return null;
}

function evaluateAtFixedBudget(
  detector: TypologyCandidate,
  holdout: Case[],
  reviewBudget: number
): TemporalPolicyMetrics {
  const selected = holdout
    .filter((caseItem) => policyMatchesCase(detector, caseItem))
    .sort((a, b) =>
      PRIORITY_RANK[b.review_priority] - PRIORITY_RANK[a.review_priority] ||
      b.evidence_records.length - a.evidence_records.length ||
      b.signals.length - a.signals.length ||
      a.id.localeCompare(b.id)
    )
    .slice(0, reviewBudget);
  const selectedIds = new Set(selected.map((caseItem) => caseItem.id));
  const positiveYield = selected.filter((caseItem) => latestCaseLabel(caseItem) === true).length;
  const falseAlerts = selected.filter((caseItem) => latestCaseLabel(caseItem) === false).length;
  const missedPositiveCaseIds = holdout
    .filter((caseItem) => latestCaseLabel(caseItem) === true && !selectedIds.has(caseItem.id))
    .map((caseItem) => caseItem.id)
    .sort();
  return {
    selected_case_ids: selected.map((caseItem) => caseItem.id),
    positive_yield: positiveYield,
    positive_yield_pct: reviewBudget ? Math.round((positiveYield / reviewBudget) * 100) : 0,
    false_alerts: falseAlerts,
    unlabelled_selected: selected.filter((caseItem) => latestCaseLabel(caseItem) === null).length,
    missed_positive_case_ids: missedPositiveCaseIds,
  };
}

/**
 * Splits the cases chronologically (oldest 60% for development, newest 40% for
 * held-out evaluation), then compares both policies at the same fixed queue budget.
 * Dispositions are read only after detector matches are computed and only score the
 * evaluation; they are never detector inputs.
 */
export function evaluateTemporalComparison(
  cases: Case[],
  baseline: TypologyCandidate,
  candidate: TypologyCandidate
): TemporalComparison {
  const ordered = [...cases].sort((a, b) =>
    Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id)
  );
  const splitAt = Math.min(Math.max(1, Math.floor(ordered.length * 0.6)), Math.max(0, ordered.length - 2));
  const train = ordered.slice(0, splitAt);
  const holdout = ordered.slice(splitAt);
  const reviewBudget = holdout.length ? Math.max(1, Math.ceil(holdout.length * 0.5)) : 0;
  const labelledCases = holdout.filter((caseItem) => latestCaseLabel(caseItem) !== null).length;
  const labelCoveragePct = holdout.length ? Math.round((labelledCases / holdout.length) * 100) : 0;
  const baselineMetrics = evaluateAtFixedBudget(baseline, holdout, reviewBudget);
  const candidateMetrics = evaluateAtFixedBudget(candidate, holdout, reviewBudget);
  const baselineSelected = new Set(baselineMetrics.selected_case_ids);
  const candidateSelected = new Set(candidateMetrics.selected_case_ids);
  const positiveCaseIds = new Set(
    holdout.filter((caseItem) => latestCaseLabel(caseItem) === true).map((caseItem) => caseItem.id)
  );
  const gainedCaseIds = [...candidateSelected].filter((id) => !baselineSelected.has(id)).sort();
  const regressionCaseIds = [...baselineSelected]
    .filter((id) => positiveCaseIds.has(id) && !candidateSelected.has(id))
    .sort();
  const reasons: string[] = [];
  if (train.length === 0) reasons.push('No earlier training period is available for a temporal holdout.');
  if (holdout.length < 2) reasons.push('At least two held-out cases are required.');
  if (labelCoveragePct < MINIMUM_LABEL_COVERAGE_PCT) {
    reasons.push(`Label coverage is ${labelCoveragePct}% (minimum ${MINIMUM_LABEL_COVERAGE_PCT}%).`);
  }
  if (regressionCaseIds.length) {
    reasons.push(`Candidate loses previously surfaced positive case(s): ${regressionCaseIds.join(', ')}.`);
  }
  if (candidateMetrics.positive_yield < baselineMetrics.positive_yield) {
    reasons.push('Candidate positive yield is lower than the baseline at the same review budget.');
  }
  if (candidateMetrics.false_alerts > baselineMetrics.false_alerts) {
    reasons.push('Candidate produces more dismissed cases than the baseline at the same review budget.');
  }
  return {
    train_case_ids: train.map((caseItem) => caseItem.id),
    holdout_case_ids: holdout.map((caseItem) => caseItem.id),
    train_end_utc: train[train.length - 1]?.created_at,
    holdout_start_utc: holdout[0]?.created_at,
    review_budget: reviewBudget,
    labelled_cases: labelledCases,
    label_coverage_pct: labelCoveragePct,
    baseline: baselineMetrics,
    candidate: candidateMetrics,
    gained_case_ids: gainedCaseIds,
    regression_case_ids: regressionCaseIds,
    gate: {
      passed: reasons.length === 0,
      minimum_label_coverage_pct: MINIMUM_LABEL_COVERAGE_PCT,
      reasons,
    },
  };
}

export function computeDetectorMetricsForWindow(
  detector: TypologyCandidate, windowFixture: ReplayWindowFixture, cases: Record<DemoScenarioId, Case>
): ReplayMetrics {
  const matches: string[] = [];
  const latency: number[] = [];
  let benign = 0, supported = 0, signals = 0;
  for (const id of windowFixture.scenario_ids) {
    const c = cases[id];
    const {values, first} = caseFeatures(c);
    const matched = detector.conditions.length > 0 && detector.conditions.every(rule => {
      const actual = values[rule.field];
    const threshold = rule.value.match(/-?[0-9]+(?:[.][0-9]+)?/);
      if (actual == null || !threshold) return false;
      const n = Number(threshold[0]);
      if (rule.operator === 'Present within' || (rule.field === 'downstream_cashout_or_device_link' && rule.value.startsWith('Present'))) return actual >= 0 && actual <= n;
      if (rule.operator === '>=') return actual >= n;
      if (rule.operator === '<=') return actual <= n;
      return rule.operator === '==' && actual === n;
    });
    if (!matched) continue;
    matches.push(c.id);
    if (EVALUATION_GROUND_TRUTH[id].evaluation_label !== 'Simulated Scam-to-Cashout Chain') benign++;
    else latency.push((Date.parse(c.created_at) - Date.parse(first.event_time)) / 60000);
    for (const signal of c.signals) {
      signals++;
      if (signal.source_evidence_ids.length && signal.source_evidence_ids.every(ref => c.evidence_records.some(e => e.id === ref))) supported++;
    }
  }
  return {matched_case_ids: matches, scenario_cases_surfaced: matches.length, queue_size: matches.length,
    false_alerts_benign: benign, event_to_case_latency_minutes: latency.length ? Math.round(latency.reduce((a,b) => a+b,0)/latency.length) : null,
    evidence_reference_completeness_pct: signals ? Math.round(100*supported/signals) : 0, is_computed_from_fixtures: true};
}
