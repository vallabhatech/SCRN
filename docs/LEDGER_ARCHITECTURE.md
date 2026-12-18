# Ledger discovery

The original five training scenarios continue to use the shared TypeScript workbench. The ledger desk accepts previously unseen records. Its Python ingestion, profile, discovery and attribution modules run in both FastAPI and a pinned Pyodide browser worker. The public demo fetches the Python runtime from the same origin, runs the CSV locally, and persists each home-bank workspace in that browser's IndexedDB across refreshes. A workspace is not shared between browsers or users. Docker serves its own assets with FastAPI and persists records across sessions.

```mermaid
flowchart TD
  A[Home ledger] --> C[Validate source and normalize]
  B[Partner disclosure] --> C
  C --> D[Append-only ledger events]
  D --> E[Prior account history]
  E --> F[Score outgoing payment]
  D --> G[Trace time-respecting transfers]
  F --> G
  G --> H[Case evidence and visibility]
  H --> I[Investigator replay]
```


## Investigator case records

Discovered-ledger cases now have a durable case-review lifecycle, separate from the seeded five-scenario workbench schema. The current case projection is retained for queueing, while each changed case snapshot is appended to `discovered_case_revisions`. Repeated imports that add no new records do not create duplicate revisions. Retraces that change a case or make it inactive append a new snapshot instead of deleting the previous one.

Analyst actions are appended to `case_review_events`. Each submission includes an `expected_revision`; the server checks it inside the same database transaction that appends the event. A stale revision returns HTTP 409, so a second analyst must reload before saving. Assignment, unassignment, Confirm, Dismiss, Escalate, and Need more information share the same revisioned activity record. Rationale and evidence references are validated against records in that case.

The detail response separates observed-record claims from explicitly marked hypotheses. Each observed claim references a transaction ID; a hypothesis carries its own evidence references and is not presented as proof of fraud. Partner disclosures carry a stable disclosure ID and retain source-observed time, effective receipt time, and path-linked time per record. New source and actor labels are marked `CALLER_DECLARED_UNVERIFIED`: authentication and source verification are not provided by this prototype and remain within prerequisite issue #4. Do not treat these labels or hashes as independently authenticated evidence.

In the browser demo, the same Python case/review functions run in the Pyodide worker. The workspace is stored in IndexedDB and protected by the browser Web Locks API where available; every write also uses an IndexedDB version check so concurrent tabs cannot silently replace a newer workspace. The local API uses SQLite immediate transactions or a PostgreSQL transaction-scoped advisory lock. Database triggers reject UPDATE/DELETE on ledger, import-audit, case-revision, and review-event history tables.

The ledger case detail exposes the summary, disclosures, review form, activity history, and revision list alongside the time-respecting replay. It does not merge the independent ledger case schema into the seeded workbench's `Case` type or its global audit page; that migration requires the common contract and authorization work tracked by issue #4.

## Storage and ingestion

POST a UTF-8 text/csv body to `/api/ingest/csv?home=A&source=A`. Partner imports also require an offset-aware `received_at`. GET `/api/discovery?home=A` and `/api/discovery/{id}?home=A&hours=24`. Each workspace is scoped to one home bank. Shared database transactions serialize writes, append events and update the affected account profiles and new case projections atomically. Exact file retries return their stored receipt; canonical transaction IDs reconcile overlapping files. Append-only guards reject UPDATE/DELETE on ledger rows. Versioned migrations backfill normalized account/currency/source columns and add sender/recipient history indexes. Imports load only matching existing IDs and the 30-day history for accounts touched by new rows; new case projections are inserted once rather than rebuilding the entire workspace. See [durable ingestion and benchmark procedure](LEDGER_INGESTION.md). Sustained bank-scale throughput must be read from a machine-specific benchmark report; multi-user authorization remains unevaluated.

Use `tx_id,event_time,observed_at,from_bank,from_account,to_bank,to_account,amount,currency,payment_rail,channel`. Canonical rows require stable transaction IDs and may not contain outcomes or case IDs. Original IBM headers are recognized separately. The adapter discards outcome labels and retains both payment and receiving amounts and currencies. Since IBM omits IDs and arrival times, identical file imports use a hash of the observable fields plus a per-file occurrence number, and receipt defaults to event time in UTC. Repartitioning indistinguishable duplicates across overlapping IBM files cannot establish stable transaction identity. Use canonical IDs for incremental imports.

## What an alert means

An account is scoped by institution, ID and currency. For each debit, both rules examine previously received credits during the preceding 30 event-time minutes. V1 requires at least 65% cumulative onward value since the earliest eligible credit. V2 also requires fan-in more than three standard deviations above the customer's same UTC window on prior days. The standard deviation has a floor of one sender. Three complete days are required. The profile reports the trailing inflow count, paid/received ratio, 7-day counterparty count and typical UTC settlement hour. Account observation age is a proxy for history coverage. A missing feed day looks like zero activity. Debit-time decisions are immutable as of receipt. An equal-receipt batch is scored against strictly earlier batches. A late credit can inform subsequent debits. Separate reversals and an arrival-triggered re-review of old debits are future extensions.

The case ID follows the triggering debit, so repeated alerts on one account can create multiple review items. This first implementation assembles a time-respecting subgraph per alert. It does not equate a connected component with collusion. By default the trace covers 24 hours on either side of the seed. The replay tracks occurrence time, receipt time and earliest link availability; a later bridge may reveal an older event. Equal link times reveal shallower paths first, then order by receipt time and transaction ID. Accounts at a second bank remain external until disclosed edges arrive. The lead-time comparison measures from the triggering debit's receipt to the actual observed cash-out event time. It describes an opportunity for human review. The service has no payment authority.

## Funds mixing

A single nominated incoming payment is the first eligible source credit by receipt time and transaction ID. Without a known opening balance, its share of an outgoing debit ranges from zero to the smaller of the incoming credit and debit, divided by the debit. FIFO and pro-rata are conditional estimates under the minimum opening balance consistent with visible movements. Amounts are calculated as decimals and accounts are separated by currency. Estimates cover the nominated debit. They are not a proof of ownership or a downstream recovery amount.
