"""Apply or roll back the ledger discovery database schema."""
import argparse
import os
import sqlite3

from backend.migrations import downgrade, migrate


def connect():
    url = os.getenv("DATABASE_URL")
    if url:
        import psycopg

        return psycopg.connect(url), "%s"
    return sqlite3.connect(os.getenv("SCRN_SQLITE", "scrn.sqlite3")), "?"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("upgrade", "downgrade"))
    parser.add_argument("--target-version", type=int, default=1)
    args = parser.parse_args()

    db, parameter = connect()
    try:
        # sqlite3 requires an explicit write lock before DDL/backfill. psycopg
        # opens its transaction automatically on the first statement.
        if parameter == "?":
            db.execute("BEGIN IMMEDIATE")
        if args.action == "upgrade":
            migrate(db, parameter)
        else:
            downgrade(db, parameter, target_version=args.target_version)
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
