"""PostgreSQL migration upgrade/rollback smoke test on a populated isolated schema.

Requires DATABASE_URL. Uses a per-run schema and drops it in a finally block.
"""
import json
import os
import uuid

import psycopg

from backend.migrations import NORMALIZED_COLUMNS, downgrade, migrate


def main():
    url = os.environ["DATABASE_URL"]
    schema = "scrn_migration_test_" + uuid.uuid4().hex
    db = psycopg.connect(url, autocommit=True)
    try:
        db.execute(f'CREATE SCHEMA "{schema}"')
        db.execute(f'SET search_path TO "{schema}"')
        db.execute(
            "CREATE TABLE ledger_events("
            "home TEXT,tx_id TEXT,event_time TEXT NOT NULL,observed_at TEXT NOT NULL,"
            "payload TEXT NOT NULL,PRIMARY KEY(home,tx_id))"
        )
        payload = {
            "tx_id": "pg-legacy-1",
            "event_time": "2025-01-01T00:00:00.000000+00:00",
            "observed_at": "2025-01-01T00:00:01.000000+00:00",
            "source_bank": "A",
            "source_observed_at": "2025-01-01T00:00:01.000000+00:00",
            "from_bank": "A",
            "from_account": "sender",
            "to_bank": "B",
            "to_account": "receiver",
            "amount": "10",
            "currency": "INR",
            "received": "10",
            "receiving_currency": "INR",
            "payment_rail": "IMPS",
            "channel": "transfer",
        }
        db.execute(
            "INSERT INTO ledger_events(home,tx_id,event_time,observed_at,payload) "
            "VALUES (%s,%s,%s,%s,%s)",
            (
                "A",
                payload["tx_id"],
                payload["event_time"],
                payload["observed_at"],
                json.dumps(payload),
            ),
        )

        db.execute("BEGIN")
        migrate(db, "%s")
        db.commit()
        columns = {
            row[0]
            for row in db.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema=current_schema() AND table_name='ledger_events'"
            ).fetchall()
        }
        assert set(NORMALIZED_COLUMNS).issubset(columns)
        normalized = db.execute(
            "SELECT source_bank,from_account,to_account,currency "
            "FROM ledger_events WHERE home=%s AND tx_id=%s",
            ("A", payload["tx_id"]),
        ).fetchone()
        assert normalized == ("A", "sender", "receiver", "INR")

        db.execute("BEGIN")
        try:
            db.execute(
                "UPDATE ledger_events SET payload=%s WHERE home=%s AND tx_id=%s",
                ("{}", "A", payload["tx_id"]),
            )
        except psycopg.Error:
            db.rollback()
        else:
            db.rollback()
            raise AssertionError("append-only ledger trigger allowed an update")

        db.execute("BEGIN")
        downgrade(db, "%s", target_version=1)
        db.commit()
        versions = db.execute(
            "SELECT version FROM schema_migrations ORDER BY version"
        ).fetchall()
        assert versions == [(1,)]
        row = db.execute(
            "SELECT payload FROM ledger_events WHERE home=%s AND tx_id=%s",
            ("A", payload["tx_id"]),
        ).fetchone()
        assert row == (json.dumps(payload),)

        db.execute("BEGIN")
        migrate(db, "%s")
        db.commit()
        assert db.execute(
            "SELECT COUNT(*) FROM ledger_events"
        ).fetchone()[0] == 1
        print("PostgreSQL populated schema migration, rollback, and re-upgrade passed.")
    finally:
        db.execute("SET search_path TO public")
        db.execute(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE')
        db.close()


if __name__ == "__main__":
    main()
