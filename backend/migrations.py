"""Versioned, reversible schema upgrades for the ledger discovery store.

Migration 2 is additive: normalized account columns are backfilled from the
immutable JSON payload, and the original ledger rows remain the source of truth.
"""
from datetime import datetime, timezone
import json


MIGRATIONS = (
    (1, "initial-ledger-schema"),
    (2, "normalized-ledger-indexes-and-import-fingerprints"),
)
NORMALIZED_COLUMNS = (
    "source_bank",
    "source_observed_at",
    "from_bank",
    "from_account",
    "to_bank",
    "to_account",
    "currency",
    "receiving_currency",
)


def _columns(db, parameter):
    if parameter == "?":
        return {
            row[1] for row in db.execute("PRAGMA table_info(ledger_events)").fetchall()
        }
    return {
        row[0]
        for row in db.execute(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema=current_schema() AND table_name='ledger_events'"
        ).fetchall()
    }


def _versions(db):
    return {
        row[0]
        for row in db.execute("SELECT version FROM schema_migrations").fetchall()
    }


def _base_schema(db, parameter):
    statements = (
        "CREATE TABLE IF NOT EXISTS ledger_events("
        "home TEXT,tx_id TEXT,event_time TEXT NOT NULL,observed_at TEXT NOT NULL,"
        "payload TEXT NOT NULL,PRIMARY KEY(home,tx_id))",
        "CREATE INDEX IF NOT EXISTS ledger_event_time "
        "ON ledger_events(home,event_time)",
        "CREATE INDEX IF NOT EXISTS ledger_receipt_time "
        "ON ledger_events(home,observed_at)",
        "CREATE TABLE IF NOT EXISTS account_profiles("
        "home TEXT,account TEXT,profile TEXT NOT NULL,PRIMARY KEY(home,account))",
        "CREATE TABLE IF NOT EXISTS discovered_cases("
        "home TEXT,id TEXT,payload TEXT NOT NULL,PRIMARY KEY(home,id))",
        "CREATE TABLE IF NOT EXISTS ledger_audit("
        "home TEXT,recorded_at TEXT,payload TEXT NOT NULL)",
    )
    for statement in statements:
        db.execute(statement)
    _restore_immutability(db, parameter)


def _drop_update_guard(db, parameter):
    if parameter == "?":
        db.execute("DROP TRIGGER IF EXISTS immutable_ledger_UPDATE")
    else:
        db.execute("DROP TRIGGER IF EXISTS immutable_ledger ON ledger_events")


def _restore_immutability(db, parameter):
    if parameter == "?":
        for action in ("UPDATE", "DELETE"):
            db.execute(
                f"CREATE TRIGGER IF NOT EXISTS immutable_ledger_{action} "
                f"BEFORE {action} ON ledger_events "
                "BEGIN SELECT RAISE(ABORT,'Ledger events are append-only'); END"
            )
        return

    found = db.execute(
        "SELECT 1 FROM pg_trigger "
        "WHERE tgrelid='ledger_events'::regclass AND tgname='immutable_ledger'"
    ).fetchone()
    if not found:
        db.execute(
            """CREATE OR REPLACE FUNCTION reject_ledger_change()
               RETURNS trigger LANGUAGE plpgsql AS $$
               BEGIN RAISE EXCEPTION 'Ledger events are append-only'; END;
               $$"""
        )
        db.execute(
            "CREATE TRIGGER immutable_ledger BEFORE UPDATE OR DELETE "
            "ON ledger_events FOR EACH ROW EXECUTE FUNCTION reject_ledger_change()"
        )


def _executemany(db, statement, rows):
    cursor = db.cursor()
    try:
        cursor.executemany(statement, rows)
    finally:
        cursor.close()


def _record_version(db, parameter, version, name):
    applied_at = datetime.now(timezone.utc).isoformat()
    db.execute(
        "INSERT INTO schema_migrations(version,name,applied_at) VALUES ("
        + ",".join([parameter] * 3)
        + ")",
        (version, name, applied_at),
    )


def _add_normalized_columns(db, parameter):
    columns = _columns(db, parameter)
    _drop_update_guard(db, parameter)
    for column in NORMALIZED_COLUMNS:
        if column not in columns:
            db.execute(f"ALTER TABLE ledger_events ADD COLUMN {column} TEXT")

    last_key = None
    while True:
        if last_key is None:
            rows = db.execute(
                "SELECT home,tx_id,payload FROM ledger_events "
                "ORDER BY home,tx_id LIMIT 1000"
            ).fetchall()
        else:
            rows = db.execute(
                "SELECT home,tx_id,payload FROM ledger_events "
                f"WHERE (home,tx_id)>({parameter},{parameter}) "
                "ORDER BY home,tx_id LIMIT 1000",
                last_key,
            ).fetchall()
        if not rows:
            break

        updates = []
        for home, tx_id, payload in rows:
            event = json.loads(payload)
            updates.append(
                (
                    event.get("source_bank"),
                    event.get("source_observed_at", event.get("observed_at")),
                    event.get("from_bank"),
                    event.get("from_account"),
                    event.get("to_bank"),
                    event.get("to_account"),
                    event.get("currency"),
                    event.get("receiving_currency", event.get("currency")),
                    home,
                    tx_id,
                )
            )
        _executemany(
            db,
            "UPDATE ledger_events SET source_bank=?,source_observed_at=?,"
            "from_bank=?,from_account=?,to_bank=?,to_account=?,currency=?,"
            "receiving_currency=? WHERE home=? AND tx_id=?".replace("?", parameter),
            updates,
        )
        last_key = (rows[-1][0], rows[-1][1])

    db.execute(
        "CREATE INDEX IF NOT EXISTS ledger_sender_history ON "
        "ledger_events(home,from_bank,from_account,currency,observed_at)"
    )
    db.execute(
        "CREATE INDEX IF NOT EXISTS ledger_recipient_history ON "
        "ledger_events(home,to_bank,to_account,receiving_currency,observed_at)"
    )
    db.execute(
        "CREATE TABLE IF NOT EXISTS ledger_imports("
        "home TEXT NOT NULL,source_bank TEXT NOT NULL,file_sha256 TEXT NOT NULL,"
        "recorded_at TEXT NOT NULL,row_count INTEGER NOT NULL,payload TEXT NOT NULL,"
        "PRIMARY KEY(home,source_bank,file_sha256))"
    )
    _restore_immutability(db, parameter)


def migrate(db, parameter):
    """Upgrade an empty or legacy populated DB to the latest schema version.

    Call inside the same transaction as the operation that first needs the
    schema. This makes the migration and subsequent write atomic.
    """
    db.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations("
        "version INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL)"
    )
    versions = _versions(db)
    if 1 not in versions:
        _base_schema(db, parameter)
        _record_version(db, parameter, 1, MIGRATIONS[0][1])
    if 2 not in versions:
        _add_normalized_columns(db, parameter)
        _record_version(db, parameter, 2, MIGRATIONS[1][1])


def downgrade(db, parameter, target_version=1):
    """Roll back additive migrations while preserving ledger and import receipts.

    The supported rollback target is version 1. File-fingerprint receipts are
    copied to the legacy audit table before the migration-2 registry is removed.
    """
    if target_version != 1:
        raise ValueError("Only rollback to schema version 1 is supported")
    if 2 not in _versions(db):
        return

    imported = db.execute(
        "SELECT home,recorded_at,file_sha256,payload FROM ledger_imports"
    ).fetchall()
    audited_hashes = set()
    for home, payload in db.execute(
        "SELECT home,payload FROM ledger_audit"
    ).fetchall():
        try:
            fingerprint = json.loads(payload).get("file_sha256")
            if fingerprint:
                audited_hashes.add((home, fingerprint))
        except (TypeError, ValueError):
            continue

    for home, recorded_at, file_sha256, payload in imported:
        if (home, file_sha256) not in audited_hashes:
            db.execute(
                "INSERT INTO ledger_audit(home,recorded_at,payload) VALUES ("
                + ",".join([parameter] * 3)
                + ")",
                (home, recorded_at, payload),
            )

    db.execute("DROP INDEX IF EXISTS ledger_sender_history")
    db.execute("DROP INDEX IF EXISTS ledger_recipient_history")
    db.execute("DROP TABLE IF EXISTS ledger_imports")
    columns = _columns(db, parameter)
    for column in reversed(NORMALIZED_COLUMNS):
        if column in columns:
            db.execute(f"ALTER TABLE ledger_events DROP COLUMN {column}")
    db.execute(
        "DELETE FROM schema_migrations WHERE version=?".replace("?", parameter),
        (2,),
    )
