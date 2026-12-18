# Human-reviewed evidence-request workflow

## Scope and trust boundary

The workflow is part of the seeded five-scenario investigator workbench. It reads the existing case evidence records and their observed, derived, hypothesis, unavailable, and counterevidence classifications. It does not consume the CSV-discovery ledger schema. The two paths remain intentionally separate under [ADR-0004](decisions/ADR-0004-workbench-ledger-and-audit-boundaries.md).

All cases and request outcomes in this prototype are synthetic. Recommendations are deterministic catalog matches, not an AI-generated conclusion, legal determination, service commitment, or fraud verdict. The catalog is provisional: the two practitioner interviews recorded in [FIELD_RESEARCH.md](FIELD_RESEARCH.md) have not been conducted, so delay, effort, provider, and assumptions have not been validated by practitioners.

## Recommendation behavior

A catalog entry is eligible only when its case predicate finds a relevant evidence gap or counterexample. Eligible entries are sorted by a fixed priority score and catalog ID, then assigned sequential ranks. The output includes:

- The specific missing field and the team or institution most likely to hold it.
- A provisional response-time range and analyst-effort estimate. Costs are expressed as effort because no supported monetary cost data exists.
- Uncertainty and explicit assumptions that an analyst must verify.
- A description of how a response could strengthen or weaken a review hypothesis without deciding the disposition.
- The case evidence IDs used to match the option.

When an upstream event is already present, the catalog suppresses duplicate requests for that field. Missing information remains unknown; it is never interpreted as evidence that an event did not occur. Estimates are not SLAs and depend on disclosure authority, provider process, retention, and case-specific facts.

## Analyst action log

An analyst may **Choose**, **Defer**, or **Reject** each current recommendation. Every action requires a rationale and a user-entered analyst label and is appended to the case with the recommendation, missing field, likely provider, and timestamp. A corresponding activity-record entry is appended as well. Old case records remain readable because this field is optional and defaults to an empty history when absent.

The label is not an authenticated identity. This prototype does not implement multi-user authorization or four-eyes review. In browser demo mode, state is saved in the browser store. In the connected local API mode, the same workbench operation runs in the FastAPI transaction and writes to its records store. Resetting demo data resets the seeded case history.

**No external request is sent.** The action only updates the internal synthetic case and activity records. It does not send email, call a partner API, contact a customer, query a bank, or trigger an account/payment action.

## Synthetic hold-out evaluation

The unit suite contains three synthetic hold-out variants: a missing ATM terminal trace, missing beneficiary ownership/KYC, and missing device/session telemetry. Each has a predeclared expected top-ranked request and a predeclared before/after review outcome. Current results:

| Measure | Result |
| --- | ---: |
| Hold-out scenarios evaluated | 3 |
| Expected top-ranked request matched | 3 / 3 (100%) |
| Scenarios with an expected decision change after the hypothetical response | 2 / 3 (66.7%) |

This is a contract/regression check for rule matching and the workflow's ability to represent a changed decision. The outcomes are authored synthetic assumptions, not observed reviewer behavior, independent field validation, or evidence of real-world decision impact. The unchanged third outcome is retained to avoid assuming every additional record should alter a decision. A meaningful external evaluation still requires a separately curated unseen case set and blinded reviewer decisions, with the same cases assessed before and after the returned evidence.

Run the focused suite with:

~~~sh
node --test src/utils/evidenceRequestWorkflow.test.ts
~~~

Run all configured TypeScript tests with:

~~~sh
node --test src/utils/*.test.ts
~~~

See [Evaluation and Demo](EVALUATION_AND_DEMO.md) for the broader synthetic evaluation boundary.
