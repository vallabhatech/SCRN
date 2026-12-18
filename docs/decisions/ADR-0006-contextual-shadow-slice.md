# ADR-0006: Shared Python contextual scoring in shadow mode

Status: Accepted for synthetic prototype, 2026-12-19.

Keep V1/V2 and both existing case contracts. Run V3 as a separate comparison using the same pure Python source in Pyodide and FastAPI. Public Vercel remains a static demonstration; PostgreSQL/Redis/Celery stay in loopback Docker Compose. No AWS or paid service is provisioned.

A verified synthetic context can explain only scoped behavioral deviations. It cannot remove independently visible network evidence. Profile uncertainty remains distinct from suspicion. The latest 24h is excluded from baseline adaptation.

Alternative rejected: independent TypeScript/Python scoring implementations, which invite divergent semantics; replacing existing scoring without validation; adding learned models solely for perceived sophistication; public deployment of the unauthenticated prototype API.

Consequences: startup downloads the Python runtime; V3 interactive CSVs are capped at 2,000 rows; weights are provisional; bank attestation and production identity remain absent. Low-level incremental ingestion benchmarks do not measure full case snapshot refresh. Independent evaluation is required before policy promotion.
