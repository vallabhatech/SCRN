# ADR-0005: Human-reviewed evidence requests remain internal and provisional

- **Status:** Accepted for prototype
- **Date:** 2026-12-08

## Context

The case workbench contains explicit missing-evidence records and synthetic cross-institution trails. An investigator may benefit from a concrete next step, but the prototype has no verified institution-specific disclosure route, response SLA, cost data, legal authority, authentication, or practitioner-approved catalog. A recommendation must not be mistaken for a bank request or for evidence that the institution can disclose a field.

## Decision

- Match a fixed, deterministic catalog against case evidence gaps and counterevidence, and rank matches using a stable rule score and catalog ID tie-break.
- Display the requested field, likely provider, provisional response-time and analyst-effort ranges, uncertainty, assumptions, and potential review-decision effect.
- Require an analyst to Choose, Defer, or Reject with a rationale and a user-entered actor label. Append the action to the case and activity record.
- Keep all actions internal to the synthetic prototype. Do not send email, partner messages, API requests, or payment/account instructions.
- Treat catalog entries and hold-out outcomes as engineering assumptions until validated by participant-approved research. Do not invent interview evidence.
- Preserve the boundary between the seeded workbench and CSV ledger intake described in ADR-0004.

## Consequences and limitations

- The action history is persisted in browser demo state or in the connected local FastAPI workspace. The optional case field keeps older stored case records readable.
- Actor labels are not authenticated identities. The prototype has no RBAC, four-eyes approval, or multi-user conflict resolution.
- Time and effort bands are planning estimates, not measured partner SLAs or monetary cost.
- The three committed hold-out variants are synthetic regression cases with authored expected outcomes. Their top-1 match and decision-change figures do not establish external effectiveness.
- A production workflow requires practitioner interviews, institution/legal validation of each provider route and disclosure, security/access controls, concurrency guarantees, and independently curated blinded evaluation.

## Evidence

- [Issue #9](https://github.com/vallabhatech/begins/issues/9)
- [Field-research status](../FIELD_RESEARCH.md)
- [Evidence-request workflow](../EVIDENCE_REQUEST_WORKFLOW.md)
- [Workbench and ledger boundary](ADR-0004-workbench-ledger-and-audit-boundaries.md)
