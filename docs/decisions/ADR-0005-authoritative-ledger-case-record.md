# ADR-0005: Authoritative ledger case records

- **Status:** Accepted for the ledger-discovery prototype
- **Date:** 2026-12-08

## Context

Ledger discovery previously rebuilt its current case projection after import and exposed only the projection and import receipts. The review/disposition lifecycle belongs to a separate seeded workbench schema. This left imported ledger cases without durable assignment, analyst activity, revision history, or a compare-and-swap decision boundary.

## Decision

- Keep stable discovered-case IDs and current projections, but append a hashed snapshot whenever a re-import or re-trace changes the case record or its active state.
- Persist every review and assignment action as an immutable event with actor label, rationale, evidence references, state, and a monotonically increasing per-case revision.
- Require clients to submit the revision they reviewed. Reject stale writes with HTTP 409 in the same transaction as event insertion.
- Separate observed-record claims from hypotheses, and preserve partner source-observed, effective received, and path-linked times with a disclosure identifier.
- Use IndexedDB persistence for browser-only workspaces and transactional storage for the local API. Browser writes use Web Locks where available and an IndexedDB write-version compare-and-swap as a cross-tab fallback.
- Mark source and actor labels caller-declared and unverified. Do not represent this prototype boundary as authentication, source attestation, or production tamper-proof evidence.

## Alternatives considered

1. **Overwrite the discovered case on every import:** rejected because it destroys the prior case snapshot and obscures how a late disclosure changed the investigation.
2. **Reuse the seeded workbench `Case` and audit types immediately:** rejected because IDs, evidence contracts, storage transactions, and authorization are not yet shared; the cross-schema migration is tracked by issue #4.
3. **Last-write-wins analyst updates:** rejected because two analysts could unknowingly erase each other's decisions. Revision compare-and-swap is explicit and testable.

## Consequences

- Review history survives refresh and case re-tracing in both browser and local API modes.
- Historical case-data snapshots and review events are append-only; the current case projection remains mutable.
- A stale analyst write is rejected and must be reconciled by reloading the case.
- Browser-local workspaces remain local to one browser profile and are not a multi-user shared database.
- Identity verification, partner source verification, institution/workspace authorization, and independent access review are still required before production use.

## Evidence

- [Ledger review helper](../../backend/services/case_record.py)
- [Ledger API](../../backend/ledger_api.py)
- [Browser workspace store](../../src/services/ledgerClient.ts)
- [Ledger case detail and replay](../../src/components/LedgerDesk.tsx)
- [Requirements and security dependency](../REQUIREMENTS.md)
