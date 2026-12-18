# SCRN operator and contributor guide

## Start a disposable workspace

Install Docker with Compose, clone the repository, and run `docker compose up --build` from its root. Open http://localhost:8000/ingest for ledger discovery and http://localhost:8000/docs for the generated API contract. The root page opens the five fictional investigations. Compose starts PostgreSQL and FastAPI together. Tables are created on first use. For frontend development, use Node 24, run `npm ci` then `npm run dev`, and open the URL Vite prints.

| Setting | Purpose |
|---|---|
| DATABASE_URL | PostgreSQL connection used by FastAPI. Compose supplies the local value. |
| SCRN_SQLITE | SQLite database path when DATABASE_URL is absent. |
| VITE_SCRN_API | Build-time value 1 selects the local API. The public intake runs Python in a browser worker. |
| SCRN_URL | Base URL for the HTTP verification scripts. Use a disposable workspace because the scenario check resets training data. |

## Ledger dictionary

Every canonical column comes from the importing institution's fictional or permitted source ledger. Treat bank and account identifiers as text and retain leading zeros.

| Column | Meaning |
|---|---|
| tx_id | Stable source transaction identifier used for retries and conflicts |
| event_time | Time the payment occurred, with UTC offset |
| observed_at | Time the source learned about the payment, with UTC offset |
| from_bank / from_account | Institution and account sending the payment |
| to_bank / to_account | Institution and account receiving the payment |
| amount / currency | Decimal amount paid and its currency |
| payment_rail | Transfer scheme, such as IMPS |
| channel | Operational channel, such as ATM or transfer |

The IBM adapter reads separate paid and received amounts and currencies. It derives a repeatable content-fingerprint/occurrence ID because the release has no source transaction ID; arbitrary repartitioning of indistinguishable duplicates cannot be perfectly reconciled. A partner import also supplies the time the response reached the home institution. Canonical files should supply a stable transaction ID and may include separate received_amount/receiving_currency fields. See [normalization](../backend/services/ledger.py) and the [full import contract](LEDGER_INGESTION.md).

## API walkthrough and acceptance criteria

From the repo root, run the following against a fresh local workspace.

```sh
curl -H 'Content-Type: text/csv' --data-binary @public/examples/home.csv 'http://localhost:8000/api/ingest/csv?home=A&source=A'
curl 'http://localhost:8000/api/discovery?home=A'
curl -H 'Content-Type: text/csv' --data-binary @public/examples/partner.csv 'http://localhost:8000/api/ingest/csv?home=A&source=B&received_at=2025-05-08T17:44:00Z'
```

The first receipt contains `{"accepted":22,"out_of_scope":0,"duplicates":0,"source_bank":"A","partner_received_at":null}`. Repeating it returns 22 duplicates. The queue returns cases and import history. Use the returned case ID with `GET /api/discovery/{id}?home=A`. A reviewer should see nine fixed-rule candidates and one behavioral candidate. Before the partner response the selected trail ends at B. After receipt, the same case includes the ATM record. Rewinding hides it again. A developer can verify the steps with [the database walkthrough](../backend/check_ledger.py).

## Operations and recovery

Use `docker compose logs` to inspect startup, API errors and database availability. For a rejected CSV, check the exact header, offset-aware timestamps and amount format. For an empty queue, inspect out-of-scope counts, bank codes and the selected policy. A partner source needs a response timestamp. Duplicate IDs with conflicting values require reconciliation against the source export.

Stop via `docker compose down` to retain the database volume. Browser refresh clears the public ledger. Resetting fictional scenarios is separate from deleting imported ledger data. Removing the Compose volume erases the local database. Reserve volume removal for a disposable workspace.

For a persistent installation, take a PostgreSQL logical backup with pg_dump and restore into a separate empty database with pg_restore. Verify case IDs, receipt counts and audit history before switching the connection. A restore drill and recovery-time target remain outstanding. Ledger schemas are versioned in schema_migrations. Apply or roll back the additive ledger migration with `python -m backend.manage_schema upgrade` and `python -m backend.manage_schema downgrade --target-version 1`; see [ledger migration and throughput guide](LEDGER_INGESTION.md). Take a backup before rollback or manual schema operations.

For a faulty release, identify the last passing commit in [Actions](https://github.com/vallabhatech/begins/actions), revert the faulty change on a branch, run CI, and merge the fix. A Vercel operator can restore the prior verified deployment while the fix builds. Check the public intake and its example CSV after promotion. Database changes require a separate recovery decision.

## Trust boundaries and incident handling

The public ledger lives in the visitor's tab. The local server trusts the operator who declares the source bank. Forged source labels could misrepresent evidence. A shared installation would need authenticated institutions and authorization per workspace. Keep database credentials outside Git. Transport security, encryption at rest, access reviews, retention periods, alerting and restore drills need verification in the target environment. Production throughput, independent accessibility testing and analyst time savings remain unmeasured.

If an incorrect import or disclosure is suspected, stop intake, restrict access, preserve the receipt and relevant record IDs, identify affected cases and refer the incident to the responsible operator. Recover into a separate workspace and replay verified records. Avoid putting customer data in bug reports.

## Glossary and judge questions

**FDE** means forward deployed engineering. **Fan-in** counts distinct senders to an account. **Pass-through** measures onward transfers relative to incoming funds over a time window. **Lead time** measures cash-out occurrence time minus first review time. **FIFO** attributes funds in arrival order. **Pro rata** allocates proportionally within a mixed balance.

**What can an investigator demonstrate in one minute?** Load Bank A, open Receipts, advance until ONWARD-1, and identify the evidence behind the review. Add Bank B and show the distinction between the 17:19 withdrawal and the 17:44 response. The investigator had a nine-minute review opportunity in this fictional case.

**Did the behavioral rule outperform the fixed rule?** On IBM bank 070 it produced 41 alerts versus 1,536, while losing all three labeled debits caught by the fixed rule. Evaluate both workload and missed cases.

**Can the trail establish ownership of mixed funds?** The first sender's possible share of the fictional debit ranges from zero to 22.5%. Attribution estimates depend on the balance assumption.

**Which claims can judges reproduce?** Cite the scenario ID or source hash, policy, time window, review budget, numerator and denominator. Identify injected controls. Distinguish observed events, estimated attribution and investigator hypotheses. Recovery, real-bank accuracy and investigator time savings require field evidence.

## Contributions and releases

Open an [issue](https://github.com/vallabhatech/begins/issues) with the expected behavior, a fictional input and the observed result. Use a focused branch and pull request. Follow the naming and layout in the surrounding module. For a policy change, include an example that should alert and a legitimate counterexample. Run the [CI checks](../.github/workflows/ci.yml) and explain any changed benchmark result. [Release history](https://github.com/vallabhatech/begins/commits/main/)

The research uses IBM's synthetic AML release and the Elliptic Bitcoin dataset. RBIH, RBI and MHA publications inform the operational context. [Dataset acknowledgments](../experiments/README.md) · [Field research](FIELD_RESEARCH.md)
