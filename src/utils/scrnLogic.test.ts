import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCaseSummaryTemplate,
  computeDetectorMetricsForWindow,
  computeOverviewMetrics,
  filterAndSortCases,
  formatInrMinor,
  formatUtcToLocal,
  mapDispositionToCaseStatus,
  evaluateTemporalComparison,
  validateCandidateSubmission,
  validateTypologyConditions,
  validateDispositionInput,
} from './scrnLogic.ts';
import {
  CASHOUT_EVENTS,
  INCIDENT_REPORTS,
  INITIAL_CANDIDATES,
  REPLAY_WINDOWS,
  TRANSACTIONS,
  buildCaseForScenario,
  createInitialSeedState,
} from '../data/mockScenarios.ts';
import type { Case, DemoScenarioId } from '../types/scrn';
import { createWorkbench } from '../services/workbench.ts';

test('formatInrMinor formats integer paise cleanly in INR', () => {
  assert.equal(formatInrMinor(24500000), '₹2,45,000.00');
  assert.equal(formatInrMinor(84000, true), '₹840.00 (Demo)');
});

test('formatUtcToLocal returns consistent UTC and localized strings', () => {
  const res = formatUtcToLocal('2026-12-05T04:12:00Z', 'UTC');
  assert.ok(res.utcLabel.includes('2026-12-05 04:12:00 UTC'));
  assert.equal(res.tzLabel, 'UTC');
});

test('computeOverviewMetrics calculates live counts from cases and candidates', () => {
  const cases = [
    buildCaseForScenario('victim-to-cashout'),
    buildCaseForScenario('benign-lookalike'),
  ];
  const metrics = computeOverviewMetrics(cases, INITIAL_CANDIDATES, 14);
  assert.equal(metrics.openDemoCases, 2);
  assert.equal(metrics.urgentReviewCases, 1);
  assert.equal(metrics.candidatesInReview, 2); // CAND-204 Shadow Mode + CAND-209 In Review
  assert.equal(metrics.simulatedEventsProcessed, 14);
});

test('filterAndSortCases filters by query, priority, and sorts Urgent first', () => {
  const c1 = buildCaseForScenario('benign-lookalike');
  const c2 = buildCaseForScenario('victim-to-cashout');
  const searchMap = {
    [c1.id]: 'Customer ••3391 Account ••5120',
    [c2.id]: 'Customer ••1842 Account ••7301',
  };

  const sorted = filterAndSortCases([c1, c2], { sort_by: 'priority' }, searchMap);
  assert.equal(sorted[0].id, 'SCRN-CASE-1042');

  const filtered = filterAndSortCases([c1, c2], { query: '1842' }, searchMap);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'SCRN-CASE-1042');
});

test('validateDispositionInput enforces non-empty rationale', () => {
  assert.equal(validateDispositionInput('Escalate', '').valid, false);
  assert.equal(validateDispositionInput('Escalate', 'too short').valid, true);
  assert.equal(mapDispositionToCaseStatus('Need more information'), 'More Info Requested');
});

test('validateCandidateSubmission requires reviewer and rationale', () => {
  const cand = INITIAL_CANDIDATES[1];
  assert.equal(validateCandidateSubmission(cand, '', 'Valid rationale text').valid, false);
  assert.equal(validateCandidateSubmission(cand, 'Lead Reviewer', 'short').valid, false);
  assert.equal(
    validateCandidateSubmission(cand, 'Lead Reviewer', 'Requires multi-hop exclusion check.').valid,
    true
  );
});

test('buildCaseSummaryTemplate uses deterministic template without LLM', () => {
  const c = buildCaseForScenario('victim-to-cashout');
  const txns = TRANSACTIONS.filter((t) => c.transaction_ids.includes(t.id));
  const cos = CASHOUT_EVENTS.filter((co) => c.cashout_ids.includes(co.id));
  const irs = INCIDENT_REPORTS.filter((ir) => c.incident_report_ids.includes(ir.id));
  const summary = buildCaseSummaryTemplate(c, 'Customer ••1842', 'Account ••7301', txns, cos, irs);
  assert.ok(summary.includes('₹2,45,000.00'));
  assert.ok(summary.includes('does not constitute proof of fraud'));
});

test('computeDetectorMetricsForWindow compares baseline vs candidate deterministically', () => {
  const win = REPLAY_WINDOWS[0];
  const map: Record<DemoScenarioId, Case> = {
    'victim-to-cashout': buildCaseForScenario('victim-to-cashout'),
    'benign-lookalike': buildCaseForScenario('benign-lookalike'),
    'shared-ip-noise': buildCaseForScenario('shared-ip-noise'),
    'delayed-incident-report': buildCaseForScenario('delayed-incident-report'),
    'split-fanout-path': buildCaseForScenario('split-fanout-path'),
  };

  const baseline = computeDetectorMetricsForWindow(INITIAL_CANDIDATES[0], win, map);
  const candidate = computeDetectorMetricsForWindow(INITIAL_CANDIDATES[1], win, map);

  assert.equal(baseline.false_alerts_benign, 1);
  assert.equal(candidate.false_alerts_benign, 0);
  assert.ok(candidate.scenario_cases_surfaced >= baseline.scenario_cases_surfaced);
  assert.equal(candidate.evidence_reference_completeness_pct, 100);
});



function allScenarioCases(): Case[] {
  return [
    buildCaseForScenario('victim-to-cashout'),
    buildCaseForScenario('benign-lookalike'),
    buildCaseForScenario('shared-ip-noise'),
    buildCaseForScenario('delayed-incident-report'),
    buildCaseForScenario('split-fanout-path'),
  ];
}

function withDisposition(
  caseItem: Case,
  action: 'Confirm' | 'Escalate' | 'Dismiss',
  id: string
): Case {
  return {
    ...caseItem,
    dispositions: [{
      id,
      case_id: caseItem.id,
      action,
      rationale: 'Reviewed against the cited case evidence.',
      actor: 'Test Reviewer',
      created_at: '2026-12-08T08:00:00Z',
      is_simulated: true,
    }],
  };
}

test('temporal comparison uses a chronological holdout and a shared review budget', () => {
  const cases = allScenarioCases().sort((a, b) => a.created_at.localeCompare(b.created_at));
  const holdout = cases.slice(-2);
  const labelled = cases.map((caseItem) => holdout.some((item) => item.id === caseItem.id)
    ? withDisposition(caseItem, caseItem.id === holdout[0].id ? 'Escalate' : 'Dismiss', `D-${caseItem.id}`)
    : caseItem);
  const comparison = evaluateTemporalComparison(labelled, INITIAL_CANDIDATES[1], INITIAL_CANDIDATES[1]);

  assert.equal(comparison.train_case_ids.length, 3);
  assert.deepEqual(comparison.holdout_case_ids, holdout.map((caseItem) => caseItem.id));
  assert.equal(comparison.review_budget, 1);
  assert.ok(comparison.baseline.selected_case_ids.length <= comparison.review_budget);
  assert.ok(comparison.candidate.selected_case_ids.length <= comparison.review_budget);
  assert.equal(comparison.label_coverage_pct, 100);
  assert.equal(comparison.gate.passed, true);
});

test('structured condition validation preserves supported seeded rules and rejects unsafe thresholds', () => {
  assert.equal(validateTypologyConditions(INITIAL_CANDIDATES[1].conditions).valid, true);
  assert.equal(validateTypologyConditions([{ field: 'untrusted_field', operator: '>=', value: '1' }]).valid, false);
  assert.equal(validateTypologyConditions([{ field: 'amount_minor', operator: 'exec', value: '1' }]).valid, false);
  assert.equal(validateTypologyConditions([{ field: 'amount_minor', operator: '>=', value: '-1' }]).valid, false);
  assert.equal(validateTypologyConditions([{ field: 'amount_minor', operator: '>=', value: 'NaN' }]).valid, false);
});

test('human dispositions score outcomes but do not change detector matches', () => {
  const cases = allScenarioCases();
  const labelled = cases.map((caseItem, index) => withDisposition(
    caseItem,
    index % 2 === 0 ? 'Escalate' : 'Dismiss',
    `LABEL-${index}`
  ));
  const withoutLabels = evaluateTemporalComparison(cases, INITIAL_CANDIDATES[1], INITIAL_CANDIDATES[1]);
  const withLabels = evaluateTemporalComparison(labelled, INITIAL_CANDIDATES[1], INITIAL_CANDIDATES[1]);

  assert.deepEqual(withLabels.candidate.selected_case_ids, withoutLabels.candidate.selected_case_ids);
  assert.equal(withoutLabels.label_coverage_pct, 0);
  assert.equal(withoutLabels.gate.passed, false);
  assert.ok(withoutLabels.gate.reasons.some((reason) => reason.includes('Label coverage')));
  assert.equal(withLabels.label_coverage_pct, 100);
});

test('case-derived drafts require a final finding and cite evidence plus policy version', async () => {
  let state = createInitialSeedState();
  const api = createWorkbench(() => state, (next) => { state = next; }, async () => {});
  const source = state.cases.find((caseItem) => caseItem.id === 'SCRN-CASE-1042')!;
  const input = {
    title: 'Evidence-backed pattern draft',
    description: 'Derived from investigator finding.',
    conditions: INITIAL_CANDIDATES[1].conditions,
    time_window: '60 minutes',
    exclusions: [],
    evidence_requirements: ['Source transaction ID'],
    rationale: 'Investigated onward movement pattern.',
    owner: 'Analyst',
    source_case_id: source.id,
  };
  await assert.rejects(api.createCandidateDraft(input), /final Confirm, Escalate, or Dismiss/);

  state = {
    ...state,
    cases: state.cases.map((caseItem) => caseItem.id === source.id
      ? withDisposition(caseItem, 'Escalate', 'DISP-SOURCE-1')
      : caseItem),
  };
  const created = await api.createCandidateDraft(input);

  assert.equal(created.source_disposition_id, 'DISP-SOURCE-1');
  assert.deepEqual(created.source_evidence_ids, source.evidence_records.map((evidence) => evidence.id));
  assert.equal(created.source_policy_version, 'v2.1-shadow');
  assert.equal(created.version_history[0].policy_snapshot?.version, created.version);
});

test('promotion requires an exact-version passing gate and rollback keeps old replay snapshots', async () => {
  const cases = allScenarioCases();
  const ordered = [...cases].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const holdoutIds = new Set(ordered.slice(-2).map((caseItem) => caseItem.id));
  const reviewed = cases.map((caseItem) => holdoutIds.has(caseItem.id)
    ? withDisposition(caseItem, caseItem.id === ordered[ordered.length - 1].id ? 'Dismiss' : 'Escalate', `D-${caseItem.id}`)
    : caseItem);
  let state = { ...createInitialSeedState(), cases: reviewed };
  const api = createWorkbench(() => state, (next) => { state = next; }, async () => {});
  const approval = {
    candidate_id: 'CAND-204',
    next_status: 'Approved (Demo Only)' as const,
    reviewer: 'Lead Reviewer',
    rationale: 'Reviewed held-out metrics and the gained/lost cases.',
    actor: 'Lead Reviewer',
  };

  await assert.rejects(api.transitionCandidateStatus(approval), /Promotion blocked/);
  const run = await api.startReplay({
    baseline_detector_id: 'CAND-204',
    candidate_detector_id: 'CAND-204',
    window_id: REPLAY_WINDOWS[0].id,
  });
  assert.equal(run.temporal_comparison?.gate.passed, true);
  assert.equal(run.candidate_version, 'v2.1-shadow');

  const approved = await api.transitionCandidateStatus(approval);
  assert.equal(approved.status, 'Approved (Demo Only)');
  assert.equal(
    approved.version_history.find((entry) => entry.version === 'v2.1-shadow')?.policy_snapshot?.version,
    'v2.1-shadow'
  );
  assert.equal(approved.version, 'v3.0-approved-demo');
  assert.equal(state.replay_runs[0].candidate_version, 'v2.1-shadow');

  const rolledBack = await api.transitionCandidateStatus({
    ...approval,
    next_status: 'Rolled Back',
    rationale: 'Reverting pending additional shadow monitoring.',
  });
  assert.equal(rolledBack.status, 'Rolled Back');
  assert.equal(state.replay_runs.length, 1);
  assert.equal(state.replay_runs[0].id, run.id);
  assert.equal(state.replay_runs[0].candidate_policy?.version, 'v2.1-shadow');
  assert.equal(rolledBack.version_history.at(-1)?.rollback_from_version, 'v2.1-shadow');
});


test('temporal matcher preserves the downstream Present-within rule semantics', () => {
  const detector = {
    ...INITIAL_CANDIDATES[1],
    conditions: [{
      field: 'downstream_cashout_or_device_link',
      operator: '==',
      value: 'Present within 60m',
    }],
  };
  const comparison = evaluateTemporalComparison([
    buildCaseForScenario('benign-lookalike'),
    buildCaseForScenario('split-fanout-path'),
  ], detector, detector);
  assert.ok(comparison.holdout_case_ids.includes('SCRN-CASE-5021'));
  assert.ok(comparison.candidate.selected_case_ids.includes('SCRN-CASE-5021'));
});
