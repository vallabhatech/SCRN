import json
from fastapi import APIRouter, Body, HTTPException

from .migrations import migrate
from .services.discovery import collect, discover, detail
from .services.ingestion import MAX_IMPORT_BYTES, ingest_csv
from .services.case_record import (
    RevisionConflict,
    append_case_revision,
    append_review_event,
    attach_case_record,
    queue_case_record,
)

router = APIRouter()


def schema(db, parameter):
    """Apply transactional schema migrations; safe for old populated workspaces."""
    migrate(db, parameter)
    for sql in (
        "CREATE TABLE IF NOT EXISTS ledger_events(home TEXT,tx_id TEXT,event_time TEXT NOT NULL,observed_at TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(home,tx_id))",
        "CREATE INDEX IF NOT EXISTS ledger_event_time ON ledger_events(home,event_time)",
        "CREATE INDEX IF NOT EXISTS ledger_receipt_time ON ledger_events(home,observed_at)",
        "CREATE TABLE IF NOT EXISTS account_profiles(home TEXT,account TEXT,profile TEXT NOT NULL,PRIMARY KEY(home,account))",
        "CREATE TABLE IF NOT EXISTS discovered_cases(home TEXT,id TEXT,payload TEXT NOT NULL,PRIMARY KEY(home,id))",
        "CREATE TABLE IF NOT EXISTS ledger_audit(home TEXT,recorded_at TEXT,payload TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS discovered_case_revisions(home TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,recorded_at TEXT NOT NULL,reason TEXT NOT NULL,snapshot_hash TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(home,id,revision))",
        "CREATE TABLE IF NOT EXISTS case_review_events(home TEXT NOT NULL,case_id TEXT NOT NULL,revision INTEGER NOT NULL,recorded_at TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(home,case_id,revision))",
    ):
        db.execute(sql)
    if parameter == "?":
        for action in ("UPDATE", "DELETE"):
            db.execute(
                f"CREATE TRIGGER IF NOT EXISTS immutable_ledger_{action} BEFORE {action} ON ledger_events BEGIN SELECT RAISE(ABORT,'Ledger events are append-only'); END"
            )
            for table in ("ledger_audit", "discovered_case_revisions", "case_review_events"):
                db.execute(
                    f"CREATE TRIGGER IF NOT EXISTS immutable_{table}_{action.lower()} "
                    f"BEFORE {action} ON {table} BEGIN "
                    "SELECT RAISE(ABORT,'Investigation history is append-only'); END"
                )
    else:
        found = db.execute(
            "SELECT 1 FROM pg_trigger WHERE tgrelid='ledger_events'::regclass AND tgname='immutable_ledger'"
        ).fetchone()
        if not found:
            db.execute(
                """CREATE OR REPLACE FUNCTION reject_ledger_change() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'Ledger events are append-only'; END; $$"""
            )
            db.execute(
                "CREATE TRIGGER immutable_ledger BEFORE UPDATE OR DELETE ON ledger_events FOR EACH ROW EXECUTE FUNCTION reject_ledger_change()"
            )
        db.execute(
            """CREATE OR REPLACE FUNCTION reject_investigation_history_change()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'Investigation history is append-only'; END; $$"""
        )
        for table in ("ledger_audit", "discovered_case_revisions", "case_review_events"):
            trigger = "immutable_" + table
            found = db.execute(
                "SELECT 1 FROM pg_trigger WHERE tgrelid=%s::regclass AND tgname=%s",
                (table, trigger),
            ).fetchone()
            if not found:
                db.execute(
                    f"CREATE TRIGGER {trigger} BEFORE UPDATE OR DELETE ON {table} "
                    "FOR EACH ROW EXECUTE FUNCTION reject_investigation_history_change()"
                )


def objects(db, table, col, home, parameter):
    return [
        json.loads(row[0])
        for row in db.execute(
            f"SELECT {col} FROM {table} WHERE home={parameter}", (home,)
        )
    ]


def review_history(db, parameter, home, case_id):
    rows = db.execute(
        f"SELECT payload FROM case_review_events WHERE home={parameter} AND case_id={parameter} ORDER BY revision",
        (home, case_id),
    ).fetchall()
    return [json.loads(row[0]) for row in rows]


def revision_history(db, parameter, home, case_id):
    rows = db.execute(
        f"SELECT revision,recorded_at,reason,snapshot_hash FROM discovered_case_revisions "
        f"WHERE home={parameter} AND id={parameter} ORDER BY revision",
        (home, case_id),
    ).fetchall()
    return [
        {
            "revision": row[0],
            "recorded_at": row[1],
            "reason": row[2],
            "snapshot_hash": row[3],
        }
        for row in rows
    ]


def append_revision(db, parameter, home, case_id, snapshot, recorded_at, reason):
    history = revision_history(db, parameter, home, case_id)
    revision = append_case_revision(history, snapshot, recorded_at, reason)
    if revision is None:
        return history[-1]["revision"] if history else 0
    db.execute(
        f"INSERT INTO discovered_case_revisions VALUES ({parameter},{parameter},{parameter},{parameter},{parameter},{parameter},{parameter})",
        (
            home,
            case_id,
            revision["revision"],
            revision["recorded_at"],
            revision["reason"],
            revision["snapshot_hash"],
            revision["snapshot_json"],
        ),
    )
    return revision["revision"]


def create_routes(transaction):
    @router.post("/api/ingest/csv")
    def ingest(
        home: str,
        source: str,
        received_at: str = "",
        csv_text: str = Body(media_type="text/csv"),
    ):
        if len(csv_text.encode("utf-8")) > MAX_IMPORT_BYTES:
            raise HTTPException(413, "Use a slice below 8 MB")
        try:
            with transaction() as (db, parameter):
                return ingest_csv(
                    db, parameter, home, source, received_at, csv_text
                )
            with transaction() as (db, p):
                schema(db, p)
                existing = objects(db, "ledger_events", "payload", home, p)
                new, receipt = collect(existing, csv_text, home, source, received_at)
                if new:
                    cur = db.cursor()
                    cur.executemany(
                        "INSERT INTO ledger_events VALUES (" + ",".join([p] * 5) + ")",
                        [
                            (
                                home,
                                e["tx_id"],
                                e["event_time"],
                                e["observed_at"],
                                json.dumps(e),
                            )
                            for e in new
                        ],
                    )
                    cases, profiles = discover(existing + new, home)
                    db.execute(f"DELETE FROM account_profiles WHERE home={p}", (home,))
                    cur.executemany(
                        f"INSERT INTO account_profiles VALUES ({p},{p},{p})",
                        [
                            (home, json.dumps(k), json.dumps(v))
                            for k, v in profiles.items()
                        ],
                    )
                    now = datetime.now(timezone.utc).isoformat()
                    reason = "PARTNER_DISCLOSURE" if receipt["partner_received_at"] else "LEDGER_IMPORT"
                    # Keep every stable case ID; only the current projection changes.
                    previous_cases = objects(db, "discovered_cases", "payload", home, p)
                    current_ids = {item["id"] for item in cases}
                    for previous in previous_cases:
                        previous["active"] = previous["id"] in current_ids
                        db.execute(
                            f"UPDATE discovered_cases SET payload={p} WHERE home={p} AND id={p}",
                            (json.dumps(previous), home, previous["id"]),
                        )
                        if previous["id"] not in current_ids:
                            snapshot = detail(existing + new, home, previous)
                            snapshot["active"] = False
                            append_revision(
                                db, p, home, previous["id"], snapshot, now, "RETRACE"
                            )
                    for case_item in cases:
                        current = {**case_item, "active": True}
                        exists = db.execute(
                            f"SELECT 1 FROM discovered_cases WHERE home={p} AND id={p}",
                            (home, case_item["id"]),
                        ).fetchone()
                        if exists:
                            db.execute(
                                f"UPDATE discovered_cases SET payload={p} WHERE home={p} AND id={p}",
                                (json.dumps(current), home, case_item["id"]),
                            )
                        else:
                            db.execute(
                                f"INSERT INTO discovered_cases VALUES ({p},{p},{p})",
                                (home, case_item["id"], json.dumps(current)),
                            )
                        snapshot = detail(existing + new, home, case_item)
                        snapshot["active"] = True
                        append_revision(
                            db, p, home, case_item["id"], snapshot, now, reason
                        )
                    db.execute(
                        f"INSERT INTO ledger_audit VALUES ({p},{p},{p})",
                        (home, now, json.dumps(receipt)),
                    )
                return receipt
        except (ValueError, KeyError) as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("/api/discovery-compare")
    def compare(home: str, csv_text: str = Body(media_type="text/csv")):
        if len(csv_text.encode("utf-8")) > MAX_IMPORT_BYTES:
            raise HTTPException(413, "Use a slice below 8 MB")
        try:
            rows, _ = collect([], csv_text, home, home, "")
            return discover(rows, home)[0]
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.get("/api/discovery")
    def queue(home: str):
        with transaction() as (db, parameter):
            schema(db, parameter)
            return {
                "cases": sorted(
                    objects(db, "discovered_cases", "payload", home, parameter),
                    key=lambda case: (-case["score"], case["id"]),
                ),
        with transaction() as (db, p):
            schema(db, p)
            cases = objects(db, "discovered_cases", "payload", home, p)
            for item in cases:
                item.update(
                    queue_case_record(
                        item,
                        review_history(db, p, home, item["id"]),
                        revision_history(db, p, home, item["id"]),
                    )
                )
            return {
                "cases": sorted(cases, key=lambda c: (-c["score"], c["id"])),
                "audit": [
                    json.loads(row[0])
                    for row in db.execute(
                        f"SELECT payload FROM ledger_audit WHERE home={parameter} "
                        "ORDER BY recorded_at",
                        (home,),
                    )
                ],
            }

    @router.get("/api/discovery/{case_id}")
    def case(case_id: str, home: str, hours: int = 24):
        if not 1 <= hours <= 168:
            raise HTTPException(422, "Window must be 1–168 hours")
        with transaction() as (db, parameter):
            schema(db, parameter)
            row = db.execute(
                f"SELECT payload FROM discovered_cases "
                f"WHERE home={parameter} AND id={parameter}",
                (home, case_id),
            ).fetchone()
            if not row:
                raise HTTPException(404, "Unknown case")
            return detail(
                objects(db, "ledger_events", "payload", home, parameter),
            case_detail = detail(
                objects(db, "ledger_events", "payload", home, p),
                home,
                json.loads(row[0]),
                hours,
            )
            return attach_case_record(
                case_detail,
                review_history(db, p, home, case_id),
                revision_history(db, p, home, case_id),
            )

    @router.post("/api/discovery/{case_id}/review")
    def review(case_id: str, home: str, submission: dict = Body(...)):
        try:
            with transaction() as (db, p):
                schema(db, p)
                row = db.execute(
                    f"SELECT payload FROM discovered_cases WHERE home={p} AND id={p}",
                    (home, case_id),
                ).fetchone()
                if not row:
                    raise HTTPException(404, "Unknown case")
                case_detail = detail(
                    objects(db, "ledger_events", "payload", home, p),
                    home,
                    json.loads(row[0]),
                )
                history = review_history(db, p, home, case_id)
                event = append_review_event(
                    history, submission, case_detail,
                    datetime.now(timezone.utc).isoformat(),
                )
                db.execute(
                    f"INSERT INTO case_review_events VALUES ({p},{p},{p},{p},{p})",
                    (home, case_id, event["revision"], event["recorded_at"], json.dumps(event)),
                )
                return attach_case_record(
                    case_detail,
                    history + [event],
                    revision_history(db, p, home, case_id),
                )
        except RevisionConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    return router
