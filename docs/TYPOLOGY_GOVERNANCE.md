# Versioned typology feedback and promotion gates

## Case-to-draft provenance

A pattern draft must be created from a case with a latest final disposition: **Confirm**, **Escalate**, or **Dismiss**. “Need more information” and unreviewed cases are not final findings and cannot seed a policy draft. The draft stores the source case ID, disposition ID, every source evidence-record ID, and the most recent audited detector-policy version (falling back to the active shadow/approved policy only when no case-specific detector version was recorded).

The source references are provenance only. Dispositions, case outcomes, and evaluation labels are never available to the detector feature matcher.

## Temporal holdout and fixed review budget

The replay builds a chronological case set from the five synthetic scenarios. The oldest 60% is the development period; the newest 40% is held out. Both baseline and candidate are ranked using the same case priority, evidence-record count, signal count, and stable case-ID tie-break, then truncated to the same budget (half of held-out cases, rounded up). A case's latest human disposition is read only after matching and is used to count Confirm/Escalate yield, Dismiss false alerts, and missed positive cases. Unlabelled cases remain in the denominator and queue; they are never silently treated as negative.

## Promotion requirements

An explicit reviewer must approve the exact current candidate version after a shadow replay of that version. Promotion is blocked when the held-out set has fewer than two cases, final-label coverage is below 80%, the candidate loses a positive case surfaced by the baseline, the candidate's positive yield is lower, or its dismissed-case count is higher at the same review budget. Gate reasons are persisted with the replay and exposed in the comparison screen.

## Version and rollback semantics

Every create, edit, status transition, approval, and rollback appends a version-history entry containing a policy snapshot. Replays save baseline/candidate version strings and policy snapshots alongside computed metrics. Rollback creates a new version and status/audit event; when a prior snapshot exists, its policy fields are restored without rewriting earlier history or replay results.

## Scope and limitations

This is a governance workflow for the synthetic prototype, not a live fraud-policy rollout. Its five fixture cases are too small to establish real-world detection performance. The 60/40 split is chronological at case-created time; representative, independently reviewed data should use a bank-calibrated event-time and observation-time evaluation protocol.
