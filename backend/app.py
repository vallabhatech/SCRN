"""Single-workspace synthetic investigation service, bound to loopback by Compose."""
import json
import os
import sqlite3
import subprocess
from contextlib import contextmanager
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from .ledger_api import create_routes

ROOT = Path(__file__).resolve().parent.parent
app = FastAPI(title="SCRN synthetic investigation desk")
OPERATIONS = {
    "getSnapshotSync": (0, 0), "listCases": (0, 2), "getCaseDetail": (1, 1),
    "submitDisposition": (1, 1), "recordEvidenceRequestAction": (1, 1), "listCandidates": (0, 0), "createCandidateDraft": (1, 1),
    "updateCandidateDraft": (2, 2), "transitionCandidateStatus": (1, 1),
    "startReplay": (1, 1), "listReplayRuns": (0, 0), "listAuditEvents": (0, 0),
    "runDemoScenario": (1, 1), "resetDemoState": (0, 0),
}
SECTIONS = ("cases", "candidates", "simulated_event_log", "audit_events", "replay_runs")


@contextmanager
def transaction():
    url = os.getenv("DATABASE_URL")
    if url:
        import psycopg
        db = psycopg.connect(url)
    else:
        db = sqlite3.connect(os.getenv("SCRN_SQLITE", "scrn.sqlite3"), timeout=20)
    try:
        if url:
            db.execute("SELECT pg_advisory_xact_lock(481216)")
        else:
            db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS records (section TEXT, id TEXT, position INTEGER, payload TEXT NOT NULL, PRIMARY KEY(section,id))")
        yield db, "%s" if url else "?"
        db.commit()
    finally:
        db.close()


def insert(db, parameter, rows):
    with_cursor = db.cursor()
    try:
        with_cursor.executemany("INSERT INTO records VALUES (" + ",".join([parameter]*4) + ")", rows)
    finally:
        with_cursor.close()


@app.post("/api/workbench/{operation}")
def execute(operation: str, args: list = Body(...)):
    if operation not in OPERATIONS:
        raise HTTPException(404, "Unknown operation")
    minimum, maximum = OPERATIONS[operation]
    if not minimum <= len(args) <= maximum:
        raise HTTPException(422, "Incorrect operation arguments")
    if operation == "listCases" and len(args) == 2:
        args[1] = {"latencyMs": 0, "simulateError": bool(isinstance(args[1], dict) and args[1].get("simulateError"))}
    if operation == "updateCandidateDraft":
        editable = {"title","description","conditions","time_window","exclusions","evidence_requirements","rationale"}
        if not isinstance(args[1], dict) or set(args[1]) - editable:
            raise HTTPException(422, "Unsupported draft fields")
    if operation == "submitDisposition":
        if not isinstance(args[0], dict) or args[0].get("action") not in ("Confirm","Dismiss","Escalate","Need more information"):
            raise HTTPException(422, "Unknown disposition")
    if operation == "recordEvidenceRequestAction":
        request = args[0]
        if not isinstance(request, dict) or request.get("action") not in ("Choose", "Defer", "Reject"):
            raise HTTPException(422, "Invalid evidence-request action")
        required_strings = ("case_id", "recommendation_id", "rationale", "actor")
        if any(not isinstance(request.get(field), str) for field in required_strings):
            raise HTTPException(422, "Evidence-request fields must be strings")
    if operation == "transitionCandidateStatus":
        if not isinstance(args[0], dict) or args[0].get("next_status") not in ("Draft","In Review","Approved (Demo Only)","Shadow Mode","Rejected","Rolled Back"):
            raise HTTPException(422, "Unknown candidate status")
    with transaction() as (db, parameter):
        state = {section: [] for section in SECTIONS}
        for section, payload in db.execute("SELECT section,payload FROM records ORDER BY position"):
            if section == "metadata":
                state.update(json.loads(payload))
            elif section in SECTIONS:
                state[section].append(json.loads(payload))
        seeded = "active_scenarios" in state
        request = {"operation": operation, "args": args, "state": state if seeded else None}
        process = subprocess.run(["node", str(ROOT/"backend/worker.mjs")], input=json.dumps(request),
                                 capture_output=True, text=True, timeout=15, check=True)
        reply = json.loads(process.stdout)
        if "error" in reply:
            raise HTTPException(422, reply["error"])
        updated = reply["state"]
        if not seeded or updated != state:
            db.execute("DELETE FROM records WHERE section IN ('cases','candidates','simulated_event_log','audit_events','replay_runs','metadata')")
            rows = [(section, obj["id"], pos, json.dumps(obj)) for section in SECTIONS
                    for pos, obj in enumerate(updated[section])]
            rows.append(("metadata", "workspace", 0, json.dumps({k:v for k,v in updated.items() if k not in SECTIONS})))
            insert(db, parameter, rows)
        if not seeded:
            catalog = json.loads((ROOT/"backend/seed.json").read_text())
            for key in ("customers","accounts","devices","ips","counterparties","transactions","reports","cashouts"):
                items = catalog[key]
                objects = items.values() if isinstance(items, dict) else items
                insert(db, parameter, [(key,o["id"],i,json.dumps(o)) for i,o in enumerate(objects)])
        return reply["result"]


app.include_router(create_routes(transaction))
from .contextual_api import create_routes as contextual_routes
app.include_router(contextual_routes(transaction))

if (ROOT/"dist").is_dir():
    from fastapi.responses import FileResponse
    @app.get("/ingest")
    def ledger_view():
        return FileResponse(ROOT/"dist/index.html")

    app.mount("/", StaticFiles(directory=ROOT/"dist", html=True), name="frontend")
