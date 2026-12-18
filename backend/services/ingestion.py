"""Transactional, incremental ledger imports.

Only the event history for accounts touched by the incoming batch and the
preceding 30-day observation window is loaded for scoring. Existing case
projections are append-only: newly triggered cases are inserted once.
"""
from datetime import datetime, timedelta, timezone
import hashlib
import json

from .discovery import collect_rows, discover
from .ledger import parse
from ..migrations import migrate


MAX_IMPORT_BYTES = 8_000_000
MAX_IMPORT_ROWS = 10_000


def _executemany(db, statement, rows):
    """Use a cursor so both sqlite3.Connection and psycopg.Connection work."""
    cursor = db.cursor()
    try:
        cursor.executemany(statement, rows)
    finally:
        cursor.close()


def _identity_method(event):
    method = event.get("identity_method")
    if method:
        return method
    # Infer the old adapter's exact synthetic ID shape, not just its prefix:
    # a canonical bank ID is allowed to begin with the letters "ibm-".
    parts = event["tx_id"].split("-")
    if (
        len(parts) == 3
        and parts[0] == "ibm"
        and len(parts[1]) == 64
        and all(char in "0123456789abcdef" for char in parts[1].lower())
        and parts[2].isdigit()
    ):
        return "content-fingerprint-occurrence"
    return "source-transaction-id"


def _existing_rows(db, parameter, home, tx_ids):
    found = {}
    # Keep SQLite below its conservative bind-parameter limit.
    for offset in range(0, len(tx_ids), 400):
        chunk = tx_ids[offset : offset + 400]
        marks = ",".join([parameter] * len(chunk))
        rows = db.execute(
            f"SELECT payload FROM ledger_events WHERE home={parameter} "
            f"AND tx_id IN ({marks})",
            (home, *chunk),
        ).fetchall()
        for (payload,) in rows:
            event = json.loads(payload)
            event.setdefault("identity_method", _identity_method(event))
            found[event["tx_id"]] = event
    return list(found.values())


def _history_for_batch(db, parameter, home, new_events):
    accounts = set()
    for event in new_events:
        accounts.add((event["from_bank"], event["from_account"], event["currency"]))
        accounts.add(
            (
                event["to_bank"],
                event["to_account"],
                event["receiving_currency"],
            )
        )
    start = min(
        datetime.fromisoformat(event["observed_at"]) for event in new_events
    ) - timedelta(days=30)
    end = max(datetime.fromisoformat(event["observed_at"]) for event in new_events)
    start_text = start.astimezone(timezone.utc).isoformat(timespec="microseconds")
    end_text = end.astimezone(timezone.utc).isoformat(timespec="microseconds")

    db.execute(
        "CREATE TEMP TABLE IF NOT EXISTS scrn_touched_accounts("
        "bank TEXT NOT NULL,account TEXT NOT NULL,currency TEXT NOT NULL,"
        "PRIMARY KEY(bank,account,currency))"
    )
    db.execute("DELETE FROM scrn_touched_accounts")
    _executemany(
        db,
        "INSERT INTO scrn_touched_accounts(bank,account,currency) "
        "VALUES (" + ",".join([parameter] * 3) + ") ON CONFLICT DO NOTHING",
        list(accounts),
    )
    # Two indexed joins avoid scanning every home-bank row in the 30-day
    # interval. UNION deduplicates a self-transfer that matches both sides.
    rows = db.execute(
        f"SELECT e.payload FROM ledger_events e "
        f"JOIN scrn_touched_accounts a ON "
        "a.bank=e.from_bank AND a.account=e.from_account AND a.currency=e.currency "
        f"WHERE e.home={parameter} AND e.observed_at>={parameter} "
        f"AND e.observed_at<={parameter} "
        "UNION "
        "SELECT e.payload FROM ledger_events e "
        "JOIN scrn_touched_accounts a ON "
        "a.bank=e.to_bank AND a.account=e.to_account "
        "AND a.currency=e.receiving_currency "
        f"WHERE e.home={parameter} AND e.observed_at>={parameter} "
        f"AND e.observed_at<={parameter}",
        (home, start_text, end_text, home, start_text, end_text),
    ).fetchall()
    return [json.loads(payload) for (payload,) in rows]


def _persist_profiles(db, parameter, home, profiles):
    rows = [
        (home, json.dumps(account), json.dumps(profile))
        for account, profile in profiles.items()
    ]
    if rows:
        _executemany(
            db,
            "INSERT INTO account_profiles(home,account,profile) "
            "VALUES (" + ",".join([parameter] * 3) + ") "
            "ON CONFLICT(home,account) DO UPDATE SET profile=excluded.profile",
            rows,
        )


def _persist_cases(db, parameter, home, cases):
    rows = [(home, case["id"], json.dumps(case)) for case in cases]
    if rows:
        _executemany(
            db,
            "INSERT INTO discovered_cases(home,id,payload) VALUES ("
            + ",".join([parameter] * 3)
            + ") ON CONFLICT(home,id) DO NOTHING",
            rows,
        )


def ingest_csv(db, parameter, home, source, received_at, csv_text):
    """Validate, deduplicate, persist and project one CSV as a single DB unit."""
    if len(csv_text.encode("utf-8")) > MAX_IMPORT_BYTES:
        raise ValueError("Use a slice below 8 MB")
    if not home.strip() or not source.strip():
        raise ValueError("Home and source bank are required")

    migrate(db, parameter)
    rows = parse(csv_text)
    if len(rows) > MAX_IMPORT_ROWS:
        raise ValueError("Maximum 10,000 rows per import")

    file_sha256 = hashlib.sha256(csv_text.lstrip("\ufeff").encode("utf-8")).hexdigest()
    previous = db.execute(
        "SELECT payload FROM ledger_imports "
        f"WHERE home={parameter} AND source_bank={parameter} "
        f"AND file_sha256={parameter}",
        (home, source, file_sha256),
    ).fetchone()
    if previous:
        original = json.loads(previous[0])
        return {
            **original,
            "accepted": 0,
            "duplicates": original.get("accepted", 0)
            + original.get("duplicates", 0),
            "replayed": True,
        }

    ids = list(dict.fromkeys(row["tx_id"] for row in rows))
    existing = _existing_rows(db, parameter, home, ids)
    new, receipt = collect_rows(existing, rows, home, source, received_at)
    receipt["file_sha256"] = file_sha256
    receipt["replayed"] = False

    if new:
        _executemany(
            db,
            "INSERT INTO ledger_events("
            "home,tx_id,event_time,observed_at,payload,source_bank,source_observed_at,"
            "from_bank,from_account,to_bank,to_account,currency,receiving_currency"
            ") VALUES (" + ",".join([parameter] * 13) + ")",
            [
                (
                    home,
                    event["tx_id"],
                    event["event_time"],
                    event["observed_at"],
                    json.dumps(event),
                    event["source_bank"],
                    event["source_observed_at"],
                    event["from_bank"],
                    event["from_account"],
                    event["to_bank"],
                    event["to_account"],
                    event["currency"],
                    event["receiving_currency"],
                )
                for event in new
            ],
        )

        context = _history_for_batch(db, parameter, home, new)
        candidate_ids = {event["tx_id"] for event in new}
        cases, profiles = discover(context, home, candidate_ids=candidate_ids)
        _persist_profiles(db, parameter, home, profiles)
        _persist_cases(db, parameter, home, cases)

        recorded_at = datetime.now(timezone.utc).isoformat()
        db.execute(
            "INSERT INTO ledger_audit(home,recorded_at,payload) VALUES ("
            + ",".join([parameter] * 3)
            + ")",
            (home, recorded_at, json.dumps(receipt)),
        )

    # Fingerprint even an overlapping/duplicate-only file. Its audit receipt is
    # not appended unless it changed the ledger, so retries cannot contradict it.
    recorded_at = datetime.now(timezone.utc).isoformat()
    db.execute(
        "INSERT INTO ledger_imports(home,source_bank,file_sha256,recorded_at,row_count,payload) "
        "VALUES (" + ",".join([parameter] * 6) + ") ON CONFLICT DO NOTHING",
        (
            home,
            source,
            file_sha256,
            recorded_at,
            len(rows),
            json.dumps(receipt),
        ),
    )
    return receipt
