# Architecture decision records

These records cover choices that materially affect SCRN trust and interpretation. They describe the current prototype boundary, not a production banking architecture.

| ADR | Decision | Status |
|---|---|---|
| [ADR-0001](ADR-0001-synthetic-data-no-live-bank-connectivity.md) | Synthetic data only; no live-bank integration or enforcement | Accepted for prototype |
| [ADR-0002](ADR-0002-temporal-provenance-and-partner-visibility.md) | Preserve event/observation/receipt/link times; require explicit partner disclosure | Accepted for prototype |
| [ADR-0003](ADR-0003-human-authority-and-shadow-feedback.md) | Human owns case decisions; feedback remains draft/review/shadow | Accepted for prototype |
| [ADR-0004](ADR-0004-workbench-ledger-and-audit-boundaries.md) | Keep workbench and CSV ledger paths distinct; disclose audit limitations | Accepted for prototype |
| [ADR-0005](ADR-0005-human-reviewed-evidence-requests.md) | Keep evidence requests deterministic, human-reviewed, internal, and provisional | Accepted for prototype |

## Review policy

Revisit an ADR when source authority, data boundary, persistence, investigator action, candidate lifecycle, or deployment trust changes. A production pilot requires institutional security, privacy, legal, fraud-operations, and engineering review. Update requirements and regression tests with any behavior-changing decision.

See [SCRN requirements](../REQUIREMENTS.md) for IDs, exit criteria, contradictions, assumptions, source dates, and verification commands.
