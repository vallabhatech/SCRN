"""Reproducible batch-ingestion throughput benchmark.

Run against PostgreSQL for an operationally representative result:
  docker compose up -d db
  DATABASE_URL=postgresql://scrn:synthetic@localhost:5432/scrn \
    python backend/benchmark_ingestion.py --counts 10000 100000 1000000

The benchmark uses the same transactional ingest_csv path as the API, splitting
work into <=10,000-row requests. It creates isolated home workspaces and prints
machine/runtime details with rows/sec and per-batch latency.
"""
import argparse
import csv
import io
import json
import os
import platform
import resource
import sqlite3
import statistics
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from backend.services.ingestion import ingest_csv


def machine_details(db, parameter):
    cpu_model = platform.processor() or "unknown"
    try:
        with open("/proc/cpuinfo", encoding="utf-8") as handle:
            for line in handle:
                if line.lower().startswith("model name"):
                    cpu_model = line.split(":", 1)[1].strip()
                    break
    except OSError:
        pass

    memory_bytes = None
    try:
        with open("/proc/meminfo", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("MemTotal:"):
                    memory_bytes = int(line.split()[1]) * 1024
                    break
    except (OSError, ValueError):
        pass

    if parameter == "%s":
        database_version = db.execute("SELECT version()").fetchone()[0]
        database_kind = "PostgreSQL"
    else:
        database_version = db.execute("SELECT sqlite_version()").fetchone()[0]
        database_kind = "SQLite in-memory"

    return {
        "os": platform.platform(),
        "machine": platform.machine(),
        "cpu_model": cpu_model,
        "logical_cpus": os.cpu_count(),
        "memory_bytes": memory_bytes,
        "python": platform.python_version(),
        "database": database_kind,
        "database_version": database_version,
    }


def connect_database():
    url = os.getenv("DATABASE_URL")
    if url:
        import psycopg

        return psycopg.connect(url), "%s"
    return sqlite3.connect(":memory:"), "?"


def batch_csv(start, count, bank):
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(
        [
            "tx_id",
            "event_time",
            "observed_at",
            "from_bank",
            "from_account",
            "to_bank",
            "to_account",
            "amount",
            "currency",
            "payment_rail",
            "channel",
        ]
    )
    epoch = datetime(2025, 1, 1, tzinfo=timezone.utc)
    for offset in range(count):
        sequence = start + offset
        timestamp = (
            epoch + timedelta(seconds=sequence)
        ).isoformat(timespec="seconds").replace("+00:00", "Z")
        account_key = sequence % 100000
        writer.writerow(
            [
                f"BENCH-{sequence:012d}",
                timestamp,
                timestamp,
                bank,
                f"source-{account_key:012d}",
                bank,
                f"beneficiary-{account_key:012d}",
                "100.00",
                "INR",
                "IMPS",
                "transfer",
            ]
        )
    return output.getvalue()


def run_size(db, parameter, total, batch_size):
    home = f"BENCH-{total}"
    elapsed_batches = []
    completed = 0
    overall_start = time.perf_counter()

    while completed < total:
        batch_count = min(batch_size, total - completed)
        payload = batch_csv(completed, batch_count, home)
        started = time.perf_counter()
        if parameter == "?":
            db.execute("BEGIN IMMEDIATE")
        # psycopg starts a transaction automatically on the first statement.
        try:
            receipt = ingest_csv(db, parameter, home, home, "", payload)
            if receipt["accepted"] != batch_count or receipt["duplicates"]:
                raise RuntimeError(f"Unexpected benchmark receipt: {receipt}")
            db.commit()
        except Exception:
            db.rollback()
            raise
        elapsed_batches.append(time.perf_counter() - started)
        completed += batch_count

    elapsed = time.perf_counter() - overall_start
    stored = db.execute(
        "SELECT COUNT(*) FROM ledger_events WHERE home=" + parameter,
        (home,),
    ).fetchone()[0]
    if stored != total:
        raise RuntimeError(f"Expected {total} rows for {home}, found {stored}")

    return {
        "records": total,
        "imports": len(elapsed_batches),
        "seconds": round(elapsed, 3),
        "records_per_second": round(total / elapsed, 1) if elapsed else None,
        "median_batch_seconds": round(statistics.median(elapsed_batches), 3),
        "max_batch_seconds": round(max(elapsed_batches), 3),
        "stored_rows": stored,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--counts",
        nargs="+",
        type=int,
        default=[10000, 100000, 1000000],
    )
    parser.add_argument("--batch-size", type=int, default=10000)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()

    if args.batch_size < 1 or args.batch_size > 10000:
        parser.error("--batch-size must be between 1 and 10000")
    if any(count < 1 for count in args.counts):
        parser.error("all counts must be positive")

    db, parameter = connect_database()
    try:
        machine = machine_details(db, parameter)
        db.commit()
        results = {
            "machine": machine,
            "batch_size": args.batch_size,
            "results": [
                run_size(db, parameter, count, args.batch_size)
                for count in args.counts
            ],
            "peak_rss_kib": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        }
    finally:
        db.close()

    rendered = json.dumps(results, indent=2)
    print(rendered)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
