export type ReviewPriority = 'Urgent Review' | 'Elevated Review' | 'Standard Review';
export type CaseStatus = 'Open' | 'Escalated' | 'Confirmed' | 'Dismissed' | 'More Info Requested';
export type DispositionAction = 'Confirm' | 'Escalate' | 'Dismiss' | 'Need more information';

export type TypologyStatus =
  | 'Draft'
  | 'In Review'
  | 'Shadow Mode'
  | 'Approved (Demo Only)'
  | 'Rejected'
  | 'Rolled Back';

export type DemoScenarioId =
  | 'victim-to-cashout'
  | 'benign-lookalike'
  | 'shared-ip-noise'
  | 'delayed-incident-report'
  | 'split-fanout-path';

export type ScreenId = 'context-intelligence'
  | 'overview'
  | 'queue'
  | 'case-detail'
  | 'typology-lab'
  | 'replay'
  | 'audit'
  | 'simulator';

export interface Institution {
  id: string;
  name: string;
  short_code: string;
  is_simulated_partner: boolean;
}

export interface Customer {
  id: string;
  masked_label: string;
  institution_id: string;
  segment: string;
  typical_ticket_minor: number;
  is_simulated: true;
}

export interface Account {
  id: string;
  masked_number: string;
  customer_id: string;
  institution_id: string;
  account_age_days: number;
  role_in_case: 'sender' | 'recipient' | 'onward_recipient' | 'cashout_linked' | 'benign_counterparty';
  is_cross_institution: boolean;
  is_simulated: true;
}

export interface Device {
  id: string;
  masked_label: string;
  device_type: string;
  first_seen_utc: string;
  is_new_for_customer: boolean;
  is_simulated: true;
}

export interface IPAddress {
  id: string;
  masked_ip: string;
  network_type: 'Residential ISP' | 'Mobile Carrier' | 'Public / Shared NAT' | 'ATM Switch';
  region_label: string;
  is_shared_public: boolean;
  is_simulated: true;
}

export interface Counterparty {
  id: string;
  masked_label: string;
  account_id: string;
  institution_id: string;
  category: string;
  is_new_beneficiary: boolean;
  is_simulated: true;
}

export interface Transaction {
  id: string;
  scenario_id: DemoScenarioId;
  from_account_id: string;
  to_account_id: string;
  institution_from_id: string;
  institution_to_id: string;
  amount_minor: number;
  currency: 'INR';
  channel: 'UPI-Sim' | 'IMPS-Sim' | 'NEFT-Sim' | 'ATM-Sim';
  event_time: string;
  observed_at: string;
  is_cross_institution: boolean;
  note: string;
  is_simulated: true;
}

export interface CashOutEvent {
  id: string;
  scenario_id: DemoScenarioId;
  account_id: string;
  institution_id: string;
  device_id?: string;
  amount_minor: number;
  currency: 'INR';
  channel: 'Simulated ATM Withdrawal' | 'Simulated Branch Cash Counter' | 'Simulated Agent Cash-Out';
  status: 'Attempted' | 'Completed (Simulated)' | 'Declined (Simulated)';
  location_label: string;
  event_time: string;
  observed_at: string;
  is_cross_institution: boolean;
  is_simulated: true;
}

export interface IncidentReport {
  id: string;
  scenario_id: DemoScenarioId;
  customer_id: string;
  account_id: string;
  report_channel: 'Customer Helpline (Sim)' | 'Branch Escalation (Sim)' | 'In-App Dispute (Sim)';
  summary_text: string;
  event_time: string;
  observed_at: string;
  delay_minutes: number;
  is_simulated: true;
}

export interface EntityLink {
  id: string;
  source_id: string;
  source_type: 'customer' | 'account' | 'device' | 'ip' | 'counterparty' | 'cashout';
  target_id: string;
  target_type: 'customer' | 'account' | 'device' | 'ip' | 'counterparty' | 'cashout';
  relation_label: string;
  evidence_id: string;
  is_cross_institution: boolean;
  is_observed: boolean;
  is_simulated: true;
}

export interface EvidenceRecord {
  id: string;
  case_id: string;
  category: 'observed' | 'derived' | 'hypothesis' | 'unavailable' | 'counterevidence';
  title: string;
  detail: string;
  source_ref: string;
  event_time?: string;
  observed_at?: string;
  is_cross_institution: boolean;
  is_simulated: true;
}

export interface DetectionSignal {
  id: string;
  case_id: string;
  name: string;
  plain_explanation: string;
  signal_nature: 'Observed Fact' | 'Derived Signal';
  source_evidence_ids: string[];
  event_time: string;
  observed_at: string;
  time_window: string;
  limitations: string;
  weight_note: string;
  is_simulated: true;
}

export interface Disposition {
  id: string;
  case_id: string;
  action: DispositionAction;
  rationale: string;
  actor: string;
  created_at: string;
  is_simulated: true;
}

export type EvidenceRequestActionKind = 'Choose' | 'Defer' | 'Reject';

export interface EvidenceRequestAction {
  id: string;
  case_id: string;
  recommendation_id: string;
  missing_field: string;
  provider: string;
  action: EvidenceRequestActionKind;
  rationale: string;
  actor: string;
  created_at: string;
  is_simulated: true;
}

export interface Case {
  id: string;
  scenario_id: DemoScenarioId;
  title: string;
  review_priority: ReviewPriority;
  status: CaseStatus;
  primary_institution_id: string;
  involved_institution_ids: string[];
  linked_entity_count: number;
  top_evidence_reasons: string[];
  event_types: Array<'Transfer' | 'Device/IP' | 'Onward Transfer' | 'Cash-Out' | 'Incident Report'>;
  total_flagged_amount_minor: number;
  created_at: string;
  updated_at: string;
  last_activity_at: string;
  customer_id: string;
  primary_account_id: string;
  device_ids: string[];
  ip_ids: string[];
  counterparty_ids: string[];
  transaction_ids: string[];
  cashout_ids: string[];
  incident_report_ids: string[];
  entity_links: EntityLink[];
  evidence_records: EvidenceRecord[];
  signals: DetectionSignal[];
  dispositions: Disposition[];
  /** Optional for compatibility with case records created before evidence requests existed. */
  evidence_request_actions?: EvidenceRequestAction[];
  is_simulated: true;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  target_type: 'case' | 'candidate' | 'simulator' | 'replay' | 'evidence_request';
  target_id: string;
  action: string;
  rationale: string;
  detector_version?: string;
  related_replay_id?: string;
  is_simulated: true;
}

export interface TypologyCondition {
  field: string;
  operator: string;
  value: string;
}

export interface TypologyPolicySnapshot {
  version: string;
  title: string;
  description: string;
  conditions: TypologyCondition[];
  time_window: string;
  exclusions: string[];
  evidence_requirements: string[];
  rationale: string;
  status?: TypologyStatus;
}

export interface TypologyVersionEntry {
  previous_conditions?: TypologyCondition[];
  previous_version?: string;
  policy_snapshot?: TypologyPolicySnapshot;
  rollback_from_version?: string;
  version: string;
  timestamp: string;
  actor: string;
  summary: string;
}

export interface TypologyCandidate {
  id: string;
  title: string;
  version: string;
  status: TypologyStatus;
  owner: string;
  reviewer?: string;
  created_at: string;
  updated_at: string;
  description: string;
  conditions: TypologyCondition[];
  time_window: string;
  exclusions: string[];
  evidence_requirements: string[];
  rationale: string;
  source_case_id?: string;
  source_disposition_id?: string;
  source_evidence_ids?: string[];
  source_policy_version?: string;
  last_replay_summary?: string;
  version_history: TypologyVersionEntry[];
  is_simulated: true;
}

export interface ReplayWindowFixture {
  id: string;
  label: string;
  time_range_utc: string;
  description: string;
  scenario_ids: DemoScenarioId[];
  total_synthetic_events: number;
}

export interface ReplayMetrics {
  matched_case_ids?: string[];
  scenario_cases_surfaced: number;
  false_alerts_benign: number;
  queue_size: number;
  event_to_case_latency_minutes: number | null;
  evidence_reference_completeness_pct: number;
  is_computed_from_fixtures: boolean;
}

export interface TemporalPolicyMetrics {
  selected_case_ids: string[];
  positive_yield: number;
  positive_yield_pct: number;
  false_alerts: number;
  unlabelled_selected: number;
  missed_positive_case_ids: string[];
}

export interface TemporalPromotionGate {
  passed: boolean;
  minimum_label_coverage_pct: number;
  reasons: string[];
}

export interface TemporalComparison {
  train_case_ids: string[];
  holdout_case_ids: string[];
  train_end_utc?: string;
  holdout_start_utc?: string;
  review_budget: number;
  labelled_cases: number;
  label_coverage_pct: number;
  baseline: TemporalPolicyMetrics;
  candidate: TemporalPolicyMetrics;
  gained_case_ids: string[];
  regression_case_ids: string[];
  gate: TemporalPromotionGate;
}

export interface ReplayRun {
  id: string;
  baseline_detector_id: string;
  candidate_detector_id: string;
  baseline_version?: string;
  candidate_version?: string;
  baseline_policy?: TypologyPolicySnapshot;
  candidate_policy?: TypologyPolicySnapshot;
  temporal_comparison?: TemporalComparison;
  window_id: string;
  ran_at: string;
  status: 'Completed (Shadow Mode)';
  baseline_metrics: ReplayMetrics;
  candidate_metrics: ReplayMetrics;
  notes: string[];
  is_simulated: true;
}

export interface EvaluationGroundTruth {
  scenario_id: DemoScenarioId;
  evaluation_label: 'Simulated Scam-to-Cashout Chain' | 'Simulated Benign Lookalike' | 'Simulated Shared-Infrastructure Noise';
  expected_review_outcome: string;
  notes: string;
}

export interface SimulatedEventLogItem {
  id: string;
  scenario_id: DemoScenarioId;
  event_kind: 'Transaction' | 'Device/IP Observation' | 'Cash-Out Event' | 'Incident Report';
  summary: string;
  event_time: string;
  observed_at: string;
  processed: boolean;
  linked_case_id: string;
  is_cross_institution: boolean;
}

export interface DemoScenarioDefinition {
  id: DemoScenarioId;
  title: string;
  short_label: string;
  description: string;
  is_benign_control: boolean;
  seed_code: string;
}

export interface ScrnStoreState {
  active_scenarios: DemoScenarioId[];
  cases: Case[];
  candidates: TypologyCandidate[];
  replay_runs: ReplayRun[];
  audit_events: AuditEvent[];
  simulated_event_log: SimulatedEventLogItem[];
  last_reset_at: string;
}

// Typed API boundaries for future FastAPI integration
export interface ListCasesRequest {
  query?: string;
  priority?: ReviewPriority | 'All';
  status?: CaseStatus | 'All';
  institution_id?: string | 'All';
  event_type?: string | 'All';
  sort_by?: 'priority' | 'recent_activity';
}

export interface ListCasesResponse {
  items: Case[];
  total: number;
  simulated: true;
}

export interface SubmitDispositionRequest {
  case_id: string;
  action: DispositionAction;
  rationale: string;
  actor: string;
}

export interface SubmitDispositionResponse {
  updated_case: Case;
  audit_event: AuditEvent;
}

export interface EvidenceRequestActionInput {
  case_id: string;
  recommendation_id: string;
  action: EvidenceRequestActionKind;
  rationale: string;
  actor: string;
}

export interface EvidenceRequestActionResponse {
  updated_case: Case;
  action: EvidenceRequestAction;
  audit_event: AuditEvent;
}

export interface StartReplayRequest {
  baseline_detector_id: string;
  candidate_detector_id: string;
  window_id: string;
}

