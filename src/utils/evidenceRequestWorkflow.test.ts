import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEvidenceRequestRecommendations,
  evaluateEvidenceRequestHoldout,
  validateEvidenceRequestActionInput,
} from './scrnLogic.ts';
import { createInitialSeedState, buildCaseForScenario } from '../data/mockScenarios.ts';
import { createWorkbench } from '../services/workbench.ts';
import type { Case } from '../types/scrn';

function withUnavailableGap(
  scenario: 'victim-to-cashout' | 'benign-lookalike',
  id: string,
  title: string,
  detail: string
): Case {
  const base = buildCaseForScenario(scenario);
  return {
    ...base,
    id,
    evidence_records: [
      ...base.evidence_records
        .filter((record) => record.category !== 'unavailable')
        .map((record) => ({ ...record, case_id: id })),
      {
        id: id + '-GAP',
        case_id: id,
        category: 'unavailable',
        title,
        detail,
        source_ref: 'GAP-' + id,
        is_cross_institution: true,
        is_simulated: true,
      },
    ],
    dispositions: [],
    evidence_request_actions: [],
  };
}

test('evidence request catalog returns deterministic, ranked options with full decision context', () => {
  const caseItem = buildCaseForScenario('victim-to-cashout');
  const first = buildEvidenceRequestRecommendations(caseItem);
  const second = buildEvidenceRequestRecommendations(caseItem);

  assert.deepEqual(first, second);
  assert.deepEqual(first.map((item) => item.catalog_id), ['beneficiary-ownership', 'cashout-terminal']);
  assert.deepEqual(first.map((item) => item.rank), [1, 2]);
  for (const option of first) {
    assert.ok(option.missing_field.length > 0);
    assert.ok(option.provider.length > 0);
    assert.ok(option.expected_delay.length > 0);
    assert.ok(option.estimated_cost.length > 0);
    assert.ok(option.uncertainty.length > 0);
    assert.ok(option.assumptions.length > 0);
    assert.ok(option.potential_decision_effect.length > 0);
    assert.ok(option.evidence_context_ids.length > 0);
  }
});

test('missing incident context is suggested only when no report is attached', () => {
  const caseItem = buildCaseForScenario('benign-lookalike');
  caseItem.incident_report_ids = [];
  caseItem.evidence_records = caseItem.evidence_records.filter(
    (record) => !/incident report|customer report|dispute narrative/i.test(record.title + ' ' + record.detail)
  );
  const options = buildEvidenceRequestRecommendations(caseItem);
  assert.ok(options.some((option) => option.catalog_id === 'incident-context'));
});

test('held-out synthetic cases match the top-ranked request and measure decision changes', () => {
  const scenarios = [
    {
      id: 'HOLDOUT-ATM-01',
      caseItem: withUnavailableGap(
        'victim-to-cashout',
        'HOLDOUT-ATM-01',
        'ATM terminal completion reference unavailable',
        'The case has a withdrawal event but no terminal trace or completion code.'
      ),
      expected_recommendation_id: 'cashout-terminal',
      decision_before: 'Continue evidence review',
      decision_after_response: 'Escalate for senior review',
    },
    {
      id: 'HOLDOUT-KYC-02',
      caseItem: withUnavailableGap(
        'victim-to-cashout',
        'HOLDOUT-KYC-02',
        'Beneficiary KYC and account ownership unavailable',
        'The recipient account holder and opening provenance are not in the home-bank view.'
      ),
      expected_recommendation_id: 'beneficiary-ownership',
      decision_before: 'Maintain provisional escalation',
      decision_after_response: 'Return to routine review after a verified established owner match',
    },
    {
      id: 'HOLDOUT-DEVICE-03',
      caseItem: withUnavailableGap(
        'benign-lookalike',
        'HOLDOUT-DEVICE-03',
        'Device enrollment and session authentication telemetry unavailable',
        'The case cannot distinguish a newly enrolled handset from an existing trusted session.'
      ),
      expected_recommendation_id: 'device-session',
      decision_before: 'Standard review',
      decision_after_response: 'Standard review',
    },
  ];

  const result = evaluateEvidenceRequestHoldout(scenarios);
  assert.equal(result.evaluated_scenarios, 3);
  assert.equal(result.top1_matches, 3);
  assert.equal(result.top1_match_pct, 100);
  assert.equal(result.top1_decision_changes, 2);
  assert.equal(result.top1_decision_change_pct, 66.7);
  assert.equal(result.results[2].decision_changed, false);
});

test('evidence-request action validation requires a known action, rationale, and actor label', () => {
  assert.equal(validateEvidenceRequestActionInput('Choose', 'Record this option', 'Analyst A').valid, true);
  assert.equal(validateEvidenceRequestActionInput('Choose', 'short', 'Analyst A').valid, false);
  assert.equal(validateEvidenceRequestActionInput('Choose', 'x'.repeat(2001), 'Analyst A').valid, false);
  assert.equal(validateEvidenceRequestActionInput('Defer', 'Valid rationale', 'A').valid, false);
  assert.equal(validateEvidenceRequestActionInput('Reject', 'Valid rationale', 'Analyst A').valid, true);
});

test('workbench appends and persists evidence-request choices with case and audit provenance', async () => {
  let state = createInitialSeedState();
  const api = createWorkbench(() => state, (next) => { state = next; }, async () => {});
  const caseItem = state.cases.find((item) => item.id === 'SCRN-CASE-1042');
  assert.ok(caseItem);
  const recommendation = buildEvidenceRequestRecommendations(caseItem)[0];
  assert.ok(recommendation);

  const result = await api.recordEvidenceRequestAction({
    case_id: caseItem.id,
    recommendation_id: recommendation.id,
    action: 'Choose',
    rationale: 'Request the missing account ownership context.',
    actor: 'Analyst A',
  });

  assert.equal(result.action.provider, recommendation.provider);
  assert.equal(result.action.actor, 'Analyst A');
  assert.equal(result.updated_case.evidence_request_actions?.length, 1);
  assert.equal(state.cases.find((item) => item.id === caseItem.id)?.evidence_request_actions?.[0].id, result.action.id);
  assert.equal(state.audit_events[0].target_type, 'evidence_request');
  assert.equal(state.audit_events[0].target_id, caseItem.id);
  assert.equal(state.audit_events[0].actor, 'Analyst A');

  const reloaded = await api.getCaseDetail(caseItem.id);
  assert.equal(reloaded.caseItem.evidence_request_actions?.[0].rationale, 'Request the missing account ownership context.');
});

test('workbench rejects stale or invalid evidence-request actions without changing case history', async () => {
  let state = createInitialSeedState();
  const api = createWorkbench(() => state, (next) => { state = next; }, async () => {});
  const caseItem = state.cases.find((item) => item.id === 'SCRN-CASE-1042');
  assert.ok(caseItem);

  await assert.rejects(
    api.recordEvidenceRequestAction({
      case_id: caseItem.id,
      recommendation_id: caseItem.id + ':not-a-current-option',
      action: 'Choose',
      rationale: 'This option is no longer current.',
      actor: 'Analyst A',
    }),
    /no longer available/
  );
  await assert.rejects(
    api.recordEvidenceRequestAction({
      case_id: caseItem.id,
      recommendation_id: caseItem.id + ':beneficiary-ownership',
      action: 'Choose',
      rationale: 'short',
      actor: 'Analyst A',
    }),
    /between 8 and 2,000 characters/
  );
  await assert.rejects(
    api.recordEvidenceRequestAction({
      case_id: caseItem.id,
      recommendation_id: caseItem.id + ':beneficiary-ownership',
      action: 'Choose',
      rationale: 'x'.repeat(2001),
      actor: 'Analyst A',
    }),
    /between 8 and 2,000 characters/
  );
  assert.equal(state.cases.find((item) => item.id === caseItem.id)?.evidence_request_actions?.length ?? 0, 0);
});
