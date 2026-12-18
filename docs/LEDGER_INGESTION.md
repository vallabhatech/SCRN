# Durable and incremental ledger ingestion

This document describes the CSV ledger discovery path (/api/ingest/csv), not the separate five-scenario investigator workbench. Both paths and their storage remain backward-compatible and distinct.

## Import contract

- Canonical files require tx_id, event_time, observed_at, from_bank, from_account, to_bank, to_account, amount, currency, payment_rail, and channel.
- Canonical rows may also supply received_amount and receiving_currency where the receiving-side value/currency differs from the payment-side value/currency.
- Canonical currency values are normalized uppercase three-letter codes. The HI-Small/IBM adapter normalizes known legacy currency names (for example, US Dollar to USD) and preserves unrecognized provider labels as opaque uppercase values. No exchange-rate conversion is performed.
- Account identity is namespaced by bank and currency; different currency values are never combined into one balance/profile.
- Canonical tx_id is the source transaction identifier and must remain stable across exports from the same source. Reusing it with different immutable transaction fields is rejected.
- The same transaction may appear in both sending-bank and receiving-bank exports. It is reconciled by transaction ID and immutable event fields. A repeat from the same source must also preserve its original source observation time.
- A partner-source import still requires received_at with an explicit UTC offset. The effective observation time is the later of the source observation and partner receipt. Event time, source observation time, and effective availability remain distinct.
- A whole file is fingerprinted by SHA-256 over its UTF-8 content after removing an optional leading BOM, scoped by home workspace and declared source. Exact retries return the prior receipt and do not append another audit event.
- The 8 MB request and 10,000-row limits remain in place. Larger exports should be split into reproducible batches; stable transaction IDs allow overlapping batches to reconcile.

### Legacy HI-Small / IBM identity limitation

The original HI-Small format does not provide source transaction IDs or a source receipt timestamp. The adapter retains the existing deterministic content-hash plus per-file occurrence ordinal. This is stable when the same rows are replayed in the same snapshot/order, but indistinguishable duplicate rows cannot be perfectly reconciled across arbitrarily repartitioned or reordered overlapping exports. Do not treat a generated ibm-* fingerprint as a bank-issued transaction ID. For durable incremental or cross-export reconciliation, convert the data to the canonical schema with an upstream stable ID.

## Incremental processing

For each import, the backend:

1. Parses and validates the batch, then fingerprints the exact file.
2. Looks up only the incoming transaction IDs in the selected home workspace (chunked to stay within SQLite parameter limits).
3. Rejects conflicting IDs and filters exact duplicates/out-of-scope records.
4. Inserts only new ledger events.
5. Builds a temporary set of bank/account/currency identities touched by the new events.
6. Uses indexed sender/recipient joins to fetch at most the preceding 30-day observation history for those accounts.
7. Runs the unchanged point-in-time detector over that bounded context, but emits candidate cases only for the new transaction IDs.
8. Upserts profiles for touched accounts and inserts newly discovered case IDs with conflict protection. Existing case projections are not deleted/rebuilt.
9. Records the audit receipt and file fingerprint in the same database transaction.

A failure at parsing, reconciliation, event insertion, projection, or audit receipt causes the transaction to roll back. The API continues to return the same receipt keys for existing callers (accepted, out_of_scope, duplicates, source_bank, partner_received_at); additive file_sha256 and replayed fields are also returned.

Ledger event rows remain append-only. Normalized columns are projections of the immutable JSON payload and are maintained by migration/backfill; they exist to support the history indexes without deserializing every stored event. The five-scenario workbench screens and /api/workbench/* endpoints are not changed.

## Schema migrations

Schema versions are recorded in schema_migrations.

| Version | Change |
|---|---|
| 1 | Existing ledger tables, occurrence/receipt indexes, and append-only event guards. This is the compatibility baseline for installations that predate migration tracking. |
| 2 | Adds normalized source/account/currency/observation columns; backfills them from existing event payloads; adds sender/recipient history indexes and the ledger_imports file-fingerprint receipt table. |

The migration is idempotent and runs in the same transaction as the first ledger operation that requires the schema. For an existing installation, the first call adds the migration registry and backfills the current populated ledger before accepting the import.

Commands (with DATABASE_URL set for PostgreSQL, or SCRN_SQLITE for SQLite):

~~~sh
python -m backend.manage_schema upgrade
python -m backend.manage_schema downgrade --target-version 1
python -m backend.manage_schema upgrade
~~~

Version 2 downgrade preserves ledger event payloads and copies any otherwise-unrepresented file-fingerprint receipts to the legacy ledger_audit table before removing the v2 import registry and normalized columns. This rollback target is deliberately limited to version 1. Back up persistent data before manual rollback; exercise the migration against a restored copy of a production-like database before any institutional use.

## Throughput benchmark

The benchmark calls the same ingest_csv transaction used by FastAPI. It creates synthetic transactions with repeated sender/recipient account populations, imports in batches no larger than 10,000 rows, verifies the stored count, and records OS, CPU model, logical CPU count, memory, Python/SQLite versions, database kind, elapsed time, median/max batch duration, rows/sec, and peak RSS.

Run the PostgreSQL benchmark on the local Compose database:

~~~sh
docker compose up -d db
DATABASE_URL=postgresql://scrn:synthetic@localhost:5432/scrn python -m backend.benchmark_ingestion --counts 10000 100000 1000000 --batch-size 10000 --output benchmark-results/ledger-ingestion.json
~~~

The GitHub Actions ledger-scale-benchmark job runs the same 10k/100k/1M sequence against PostgreSQL 16 and uploads the machine report as the ledger-ingestion-benchmark artifact for 30 days. The artifact is the measured record for that CI runner; do not copy a throughput number into product claims without retaining its machine and database context. CI runner measurements are not a bank production SLA.

The benchmark is opt-in locally and is not run on every developer machine. It should be repeated on the deployment target, with representative account reuse, partner delays, concurrent writers, disk settings, and data distributions before a production capacity claim.

## Remaining external boundary

Workspace/source authorization is still supplied by request parameters. Authentication, source attestation, and preventing an analyst from selecting another workspace belong to open issue #4. Do not ingest live institutional data or treat source as authenticated bank identity until that access-control work and institution approval are complete.
