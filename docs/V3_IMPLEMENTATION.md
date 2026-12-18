# V3 contextual shadow intelligence

V3 is a bounded, working synthetic research slice. It does not replace either existing case schema or activate a banking policy. V1/V2 detection in `case_assembler.py` is unchanged. ADR-0004's workbench/ledger separation remains intact.

## Implemented contract

A canonical or IBM CSV (2 MB / 2,000 rows for interactive V3), home/source institution, target debit, observation cutoff and versioned context records enter one shared pure-Python pipeline. FastAPI and the public Vercel browser worker execute the same source. Unknown synthetic CSVs can be pasted into the custom evaluation panel; examples are not a lookup table of scores.

```mermaid
flowchart TD
  Input["CSV and source scope"] --> Visibility["Observation-time filter"]
  Visibility --> Legacy["Unchanged V1 / V2"]
  Visibility --> Profiles["Sender and recipient history"]
  Visibility --> Network["Disclosed onward records"]
  Registry["Versioned context evidence"] --> Match["Time and scope matching"]
  Profiles --> Fusion["V3 shadow assessment"]
  Network --> Fusion
  Match --> Fusion
  Fusion --> Review["Human comparison and evidence gaps"]
  Legacy --> Review
  Fusion --> Store["Append-only local assessment store"]
```

Individual profiles include median, MAD, p90, active days/hours, beneficiary history, recurring counterparties, 30m/24h/7d/30d/90d counts/flows/diversity, history length, confidence, evidence IDs and a content-derived version. Latest 24 hours are quarantined from the baseline. The recent median shift is descriptive; there is no automatic baseline learning or trained drift model. Category/occupation never enters scoring. Insufficient baseline causes behavioral abstention, not added suspicion.

V3 distinguishes suspicion, evidence strength, sender/recipient uncertainty, investigation priority and response urgency. Frequency/new-beneficiary evidence may be explained by verified, applicable cashback/shared-expense/collection contexts. Onward/cash-out contributions cannot be offset by context. Other context types can be recorded but do not yet have scoring effects. This is a conservative implementation boundary, not a universal legitimate-context model.

Network analysis adds strictly increasing event-time, one-hop, 30-minute recipient-onward observations. Existing multi-hop tracing and FIFO/proportional/min-max attribution are preserved in ledger cases. No common ownership or exact tainted-fund recovery is inferred.

## Context registry and provenance

Records include identity/version, type, bank/account, currency/rail/amount applicability, time window, creation/observation/expiry, source, evidence IDs, verification status/confidence, reviewer label and notes. Latest version **available at the cutoff** wins. Future context, wrong account/rail/currency, expiry and declared claims cannot relieve priority. Duplicate conflicting versions are rejected.

“Verified” means an explicit synthetic reviewer assertion with evidence references. It does **not** mean the provider, bank or campaign has been independently authenticated. The public editor is for counterexamples; it is not an authorized context approval system. Local context append API enforces consecutive versions and does not overwrite earlier evidence. Evaluation requests explicitly carry a registry snapshot for reproducibility; saved registry entries are not silently injected into requests.

## API and database

| Route | Behavior |
| --- | --- |
| `POST /api/contextual/evaluate` | `{scenario}` or `{payload}`; optional `without_context`; persists assessment/profile/config snapshots |
| `GET /api/contextual/contexts?home=A` | Version history |
| `POST /api/contextual/contexts?home=A` | Append next context version; identical retry is idempotent; conflict 409 |
| `POST /api/contextual/jobs` | Durable idempotent evaluation job; returns status URL |
| `GET /api/contextual/jobs/{id}` | State, attempts and result |
| `GET /api/contextual/health` | Database, job counts, Redis state and recent worker heartbeat |
| `GET /metrics` | Prometheus job gauges and cache availability |

`contextual_schema` version 1 is additive and separate from the legacy ledger migration namespace. `context_versions`, `contextual_assessments`, `behavioral_profile_versions`, `detection_configs` have update/delete guards in SQLite and PostgreSQL. Assessment identities hash inputs plus config. `processing_jobs` is mutable operational state. Source inputs remain the authoritative evidence; Redis is never the evidence store.

The merge regression in both ledger API and browser import handler is repaired. Browser dispatch now lives in an importable Python module. Candidate-only discovery is retained; review history survives retry/partner imports. Full case snapshots are refreshed for changed imports at the API/browser layer. **This snapshot step still reads the workspace and is not covered by the low-level incremental throughput benchmark.** A scalable indexed snapshot refresh is follow-up work, not a claimed performance win.

## Local operations and 8 GB laptop

Run `docker compose up --build -d`. PostgreSQL is authoritative. Redis has a 128 MB bound, no exposed port, and disposable cache. One Celery process with concurrency 1 polls durable jobs every 10 seconds. The lightweight default excludes Prometheus; add `--profile monitoring` for a loopback-only metrics UI on port 9090. No AWS resources, paid API keys or cloud backend are required. The web API binds to loopback through Compose.

Job claims are serialized by the existing transaction lock. Three attempts, exponential retry delays, terminal failed state, and recovery of running claims older than five minutes are supported. Repeated requests hash to one job; assessment insertion is idempotent. Cache keys are `scrn:v3:<workspace-hash>:assessment:<input-and-config-hash>`, TTL 300 seconds; input/config changes invalidate by key. Redis outages fall back to calculation; the database retains pending jobs while the broker recovers. A terminal failed job currently requires an operator-reviewed resubmission mechanism; cancellation and a richer jobs UI are deferred. Submission does a synchronous bounded evaluation for validation, so this is not a large-file async ingestion solution.

Use `docker compose down` to stop resources. Volumes retain evidence; `down -v` deletes it and is intentionally not part of the normal cleanup command. Resource usage has not been measured on the user's 8 GB laptop. SQLite development remains available with `SCRN_SQLITE=/tmp/scrn.sqlite3 uvicorn backend.app:app` after building assets and running `node backend/export-seed.mjs`.

## Threat model and limitations

All records must be synthetic or authorized public data. This local prototype has **no authenticated multi-user deployment boundary**: home/source/reviewer labels are caller supplied. Do not expose the API publicly or ingest private banking records. Public Vercel runs locally in each visitor's browser; V3 evaluations are transient there, while ledger reviews persist in IndexedDB. No LLM/API subscription, freeze, hold or external request exists.

CSV/request row/byte caps, schema checks, output escaping, SQL parameters, explicit source scope, append-only history and optimistic review conflicts are present. A reverse proxy body limit, real identity/RBAC/tenant isolation, signed source attestation, encryption/key management, institutional controls, dependency vulnerability remediation and independent security review remain required before a shared deployment. Evidence references are not cryptographic attestation.

Peer clustering, learned ML models, public-data V3 benchmarks, calibrated probabilities, advanced drift adaptation and graph ablation are deferred. Existing IBM/Elliptic experiments remain separate. An Elliptic Bitcoin model is not applied to UPI records. No practitioner validation is claimed.

## Evaluation and failure analysis

`python -m experiments.contextual_benchmark` reproduces `experiments/results/contextual.json`. It evaluates 84 authored variants (12 variants of seven templates), and records fixture checksum, confusion matrices, budget yield, context ablation, abstention and local compute latency. These templates were developed with the algorithm; they are **not independent held-out evidence**.

Known failures are intentionally included: a legitimate recipient settlement receives priority, and a malicious transaction with the same visible evidence as a benign promotion can be missed. This demonstrates the cost of context-based suppression instead of advertising perfect accuracy. V3 remains shadow-only. Scores and provisional weights are not calibrated; no superior production effectiveness or recovered-money claim is justified.

## Three-minute mentor demo

0:00–0:30 — “SCRN follows available evidence after a suspected scam. This screen adds individual context without treating students or occupations as risky.”

0:30–1:15 — Select Student cashback, compare. “V1 flags pass-through; V2 sees unusual fan-in. V3 links a small-payment burst to a versioned fictional promotion. The suspicion signal stays visible, while investigation priority changes.” Open sender history and context evidence.

1:15–2:00 — Select same promotion with recipient cash-out. “Promotion context does not erase independent onward evidence. We retain review urgency. Missing recipient history is stated separately.”

2:00–2:30 — Select unverified claim, then cold start. “A claim alone does not suppress signals. Insufficient history causes abstention; it is not evidence of guilt.”

2:30–3:00 — Show benign settlement limitation and evaluation report. “This is synthetic shadow evaluation. We need practitioner feedback and independent data before activation. An investigator remains responsible for decisions.”

## Competition outline

Problem and post-scam visibility gap → existing temporal ledger → cashback false alarm → V3 shared Python architecture → source/observation boundary → adversarial cash-out example → measured synthetic tradeoffs → human governance → requested practitioner validation. Reuse `PRACTITIONER_INTERVIEW_WORKSHEET.md`; interviews have not been performed.
