## V3 contextual intelligence (shadow prototype)

Open **Context intelligence** in the workbench to compare verified student cashback, suspicious recipient cash-out, unverified claims, cold starts and benign settlement limitations. V1/V2 are preserved. Both browser and local API run the same Python V3 code. Custom synthetic CSVs are supported.

[Implementation, API, schema, operations, limitations and demo script](docs/V3_IMPLEMENTATION.md) · [Synthetic evaluation JSON](experiments/results/contextual.json) · [Architecture decision](docs/decisions/ADR-0006-contextual-shadow-slice.md)

No AWS or paid API is needed. `docker compose up --build -d` starts the local API, PostgreSQL, Redis and a single Celery worker. The API is unauthenticated and loopback-only; do not expose it to private banking data or shared users.

# Scam-to-Cashout Response Network

**Challenge:** Virtusa Jatayu Season 6 — Use Case 2: Forward Deployed Engineering, Behavioral Fraud Intelligence  
## Investigate an unseen ledger

Open [Ledger intake](https://begins-amber.vercel.app/ingest) or run Docker and open http://localhost:8000/ingest. The public intake processes the CSV inside the browser tab and persists each home-bank workspace in that browser's IndexedDB across refreshes. The local intake persists imports, case projections, revisions and analyst activity in PostgreSQL. The original five-scenario desk is at /.

**Three-minute demonstration**

1. Select **Load fictional bank A example**. Compare the queue policies. Eight clinic sweeps and one unusual account qualify under V1. Only the unusual account qualifies under V2.
2. Open **Receipts · ONWARD-1**. Step through four incoming transfers totaling ₹2,45,000. At 17:10 UTC the ₹2,00,000 debit crosses both thresholds. Four recent senders exceed the usual count. The destination belongs to bank B. For PAY-1 (₹45,000), the possible share of this debit is 0–22.5%. FIFO and pro-rata yield different estimates.
3. Add the fictional bank B response and replay. Its ATM record arrives at 17:44 for a ₹60,000 withdrawal at 17:19. The first review opportunity preceded withdrawal by nine minutes. Stepping back hides that record. No hold or recovery takes place.
4. For unseen bulk intake generate the 5,000-row mixed file, select bank 070, and import. Two disclosed injected chains exercise the workflow. Review the separate untouched IBM and Elliptic results when discussing detection performance.

[Architecture and API](docs/LEDGER_ARCHITECTURE.md) · [Ledger ingestion, migrations and throughput benchmark](docs/LEDGER_INGESTION.md) · [Data, benchmark commands and failures](experiments/README.md) · [Indian banking sources and practitioner interview log](docs/FIELD_RESEARCH.md)

## Run the investigation desk locally

Install Docker with Compose, clone this repository, and run:

~~~sh
docker compose up --build
~~~

Open http://localhost:8000. FastAPI serves the built React app and runs the same TypeScript investigation rules used by the public Vercel demo. PostgreSQL stores the shared local workspace in a named volume. The public demo stores each visitor's work in their browser. The local stack is intended for a single trusted analyst on a laptop.

## Demonstrate one investigation

1. Open Operations desk and run the main scenario. Open case SCRN-CASE-1042. Compare the initial transfer with the two onward transfers, then inspect the withdrawal attempt on account ending 4118.
2. Compare event and observation times. Inspect the evidence for an earlier intake involving the receiving account. Review hypotheses and unavailable records before choosing a disposition. Geographic inconsistency requires reliable location history, which these fixtures lack.
3. Escalate the case with a rationale. Open Activity record and find the decision. Reload to confirm persistence.
4. Record a final Confirm, Escalate, or Dismiss finding on the reviewed case. Use **Create Draft Candidate from Pattern** to seed a versioned draft; it records the disposition ID, source evidence IDs, and detector-policy version.
5. Activate the full five-case fixture set in the Demo Simulator (including Split / Fan-out), then record final findings for both cases listed in the held-out comparison. In Typology lab edit the structured conditions and send the draft through review into Shadow Mode. Replay it at the same fixed review budget as the baseline. Approval is blocked until at least 80% of held-out cases have final human labels and the candidate does not regress positive yield, dismissed-case count, or previously surfaced positive cases.
6. Approve only after inspecting gained and lost cases. Rollback appends a new version and audit event; existing replay results retain the exact policy snapshots and metrics that produced them.
7. See [Typology governance](docs/TYPOLOGY_GOVERNANCE.md) for the split, label, promotion, and rollback rules. Use Reset data to restore the synthetic workspace; each reset clears reviewer changes and replay history.

## Evaluate

Run **python backend/check.py** against a **disposable running local workspace**. It resets the demo, checks the transfer chain and disposition, compares replay results, and prints elapsed assembly time. CI runs the same check with PostgreSQL. Fixture reference labels cover three simulated scam chains and two controls. Rule evaluation uses numerical evidence before reading evaluation labels. The typical ticket is a seeded proxy for the customer median. Cash-out timing comes from fixture timestamps. Text exclusions and evidence requirements are reviewer annotations.

To measure human review time, give a reviewer the same raw events and ask them to identify the onward accounts, withdrawal status and evidence IDs. Record elapsed time and correctness, then repeat with the desk on a comparable unseen case. No timed human comparison has been collected.

## Architecture

The API contract is visible at http://localhost:8000/docs. The frontend calls named workbench operations under /api/workbench/. FastAPI serializes each read or mutation inside a database transaction. A short-lived Node worker executes the shared rules. The database keeps ordered case, candidate, replay and audit records, plus the synthetic entity and transaction catalog. Evidence and account links are embedded in each case. This layout favors reproducibility on five small scenarios. Performance at bank volumes has not been evaluated.

## Documentation

- [Product brief and scope](docs/PRODUCT_AND_SCOPE.md)
- [System architecture](docs/ARCHITECTURE.md)
- [Data and detection design](docs/DATA_AND_DETECTION.md)
- [SCRN requirements and exit criteria](docs/REQUIREMENTS.md)
- [Architecture decision records](docs/decisions/README.md)
- [Privacy and governance](docs/PRIVACY_AND_GOVERNANCE.md)
- [Human-reviewed evidence-request workflow](docs/EVIDENCE_REQUEST_WORKFLOW.md)
- [Evaluation and demo plan](docs/EVALUATION_AND_DEMO.md)
- [Implementation roadmap](docs/IMPLEMENTATION_ROADMAP.md)

## Recorded walkthrough

On the five fixed cases, the two fan-out scenarios received urgent priority, the delayed report received elevated priority, and the clinic and shared-IP controls received standard priority. All signal references resolved to case evidence. In case 1042, the ATM attempt occurred 19 simulated minutes after the initial payment and appeared in the feed at 22 minutes 20 seconds. The later customer report arrived after the attempt. Case 4018 demonstrates a completed simulated withdrawal. The analyst can document its trail and disposition.

A local API run assembled and retrieved case 1042 in 0.316 seconds using SQLite. This includes two HTTP requests and worker startup. It is a single measurement on synthetic fixtures.
