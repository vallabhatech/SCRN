import json
import sqlite3
import unittest
from pathlib import Path

from backend.migrations import downgrade, migrate, NORMALIZED_COLUMNS
from backend.services.discovery import collect, discover
from backend.services.ingestion import ingest_csv
from backend.services.ledger import parse

ROOT = Path(__file__).resolve().parents[1]
HOME = (ROOT / "public/examples/home.csv").read_text()


class MigrationTest(unittest.TestCase):
    def test_upgrade_and_rollback_preserve_a_populated_legacy_database(self):
        db = sqlite3.connect(":memory:")
        db.execute(
            "CREATE TABLE ledger_events("
            "home TEXT,tx_id TEXT,event_time TEXT NOT NULL,observed_at TEXT NOT NULL,"
            "payload TEXT NOT NULL,PRIMARY KEY(home,tx_id))"
        )
        event = {
            "tx_id": "legacy-1",
            "event_time": "2025-01-01T00:00:00.000000+00:00",
            "observed_at": "2025-01-01T00:00:00.000000+00:00",
            "source_bank": "A",
            "source_observed_at": "2025-01-01T00:00:00.000000+00:00",
            "from_bank": "A",
            "from_account": "sender",
            "to_bank": "A",
            "to_account": "receiver",
            "amount": "10",
            "currency": "INR",
            "received": "10",
            "receiving_currency": "INR",
            "payment_rail": "IMPS",
            "channel": "transfer",
        }
        payload = json.dumps(event)
        db.execute(
            "INSERT INTO ledger_events(home,tx_id,event_time,observed_at,payload) "
            "VALUES (?,?,?,?,?)",
            ("A", event["tx_id"], event["event_time"], event["observed_at"], payload),
        )
        db.commit()

        migrate(db, "?")
        versions = [
            row[0]
            for row in db.execute(
                "SELECT version FROM schema_migrations ORDER BY version"
            )
        ]
        self.assertEqual(versions, [1, 2])
        columns = {
            row[1] for row in db.execute("PRAGMA table_info(ledger_events)")
        }
        self.assertTrue(set(NORMALIZED_COLUMNS).issubset(columns))
        normalized = db.execute(
            "SELECT source_bank,from_account,to_account,currency "
            "FROM ledger_events WHERE home=? AND tx_id=?",
            ("A", "legacy-1"),
        ).fetchone()
        self.assertEqual(normalized, ("A", "sender", "receiver", "INR"))

        fingerprint_payload = json.dumps(
            {"file_sha256": "abc123", "accepted": 1, "duplicates": 0}
        )
        db.execute(
            "INSERT INTO ledger_imports(home,source_bank,file_sha256,recorded_at,row_count,payload) "
            "VALUES (?,?,?,?,?,?)",
            (
                "A",
                "A",
                "abc123",
                "2025-01-01T00:01:00+00:00",
                1,
                fingerprint_payload,
            ),
        )
        db.commit()

        with self.assertRaises(sqlite3.IntegrityError):
            db.execute(
                "UPDATE ledger_events SET payload=? WHERE home=? AND tx_id=?",
                ("{}", "A", "legacy-1"),
            )
        db.rollback()

        downgrade(db, "?", target_version=1)
        versions = [
            row[0]
            for row in db.execute(
                "SELECT version FROM schema_migrations ORDER BY version"
            )
        ]
        self.assertEqual(versions, [1])
        columns = {
            row[1] for row in db.execute("PRAGMA table_info(ledger_events)")
        }
        self.assertFalse(set(NORMALIZED_COLUMNS) & columns)
        self.assertEqual(
            db.execute(
                "SELECT payload FROM ledger_events WHERE home=? AND tx_id=?",
                ("A", "legacy-1"),
            ).fetchone()[0],
            payload,
        )
        audit_receipts = [
            json.loads(row[0])
            for row in db.execute(
                "SELECT payload FROM ledger_audit WHERE home='A'"
            )
        ]
        self.assertEqual(
            [receipt["file_sha256"] for receipt in audit_receipts], ["abc123"]
        )

        migrate(db, "?")
        db.commit()
        self.assertEqual(
            db.execute("SELECT COUNT(*) FROM ledger_events").fetchone()[0], 1
        )
        db.close()


class IncrementalImportTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")

    def tearDown(self):
        self.db.close()

    def import_file(self, content, source="A", received_at=""):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            result = ingest_csv(self.db, "?", "A", source, received_at, content)
        except Exception:
            self.db.rollback()
            raise
        self.db.commit()
        return result

    def test_exact_and_overlapping_files_are_idempotent(self):
        lines = HOME.strip().splitlines()
        first = "\n".join([lines[0], *lines[1:15]]) + "\n"
        second = "\n".join([lines[0], *lines[10:21]]) + "\n"

        initial = self.import_file(first)
        self.assertEqual(initial["accepted"], 14)
        self.assertEqual(self.import_file(first)["duplicates"], 14)

        overlapping = self.import_file(second)
        self.assertEqual(overlapping["accepted"], 6)
        self.assertEqual(overlapping["duplicates"], 5)
        self.assertEqual(self.import_file(second)["duplicates"], 11)

        stored = self.db.execute(
            "SELECT COUNT(*) FROM ledger_events WHERE home='A'"
        ).fetchone()[0]
        audited = self.db.execute(
            "SELECT COUNT(*) FROM ledger_audit WHERE home='A'"
        ).fetchone()[0]
        fingerprints = self.db.execute(
            "SELECT COUNT(*) FROM ledger_imports WHERE home='A'"
        ).fetchone()[0]
        self.assertEqual(stored, 20)
        self.assertEqual(audited, 2)
        self.assertEqual(fingerprints, 2)

        cases = [
            json.loads(row[0])
            for row in self.db.execute(
                "SELECT payload FROM discovered_cases WHERE home='A'"
            )
        ]
        case_ids = [case["id"] for case in cases]
        self.assertEqual(len(case_ids), len(set(case_ids)))

    def test_cross_source_copy_of_same_transaction_is_a_duplicate(self):
        canonical = (
            "tx_id,event_time,observed_at,from_bank,from_account,to_bank,to_account,"
            "amount,currency,payment_rail,channel\n"
            "cross-1,2025-01-01T00:00:00Z,2025-01-01T00:00:01Z,"
            "A,acct-a,B,acct-b,100,INR,IMPS,transfer\n"
        )
        partner_copy = canonical.replace(
            "2025-01-01T00:00:01Z", "2025-01-01T00:00:02Z"
        )
        self.assertEqual(self.import_file(canonical, source="A")["accepted"], 1)
        result = self.import_file(
            partner_copy, source="B", received_at="2025-01-01T00:00:03Z"
        )
        self.assertEqual(result["accepted"], 0)
        self.assertEqual(result["duplicates"], 1)
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM ledger_events WHERE home='A'"
            ).fetchone()[0],
            1,
        )

    def test_failed_import_rolls_back_events_profiles_cases_and_audit(self):
        lines = HOME.strip().splitlines()
        initial = "\n".join([lines[0], *lines[1:4]]) + "\n"
        self.import_file(initial)
        before = {
            table: self.db.execute(
                f"SELECT COUNT(*) FROM {table} WHERE home='A'"
            ).fetchone()[0]
            for table in (
                "ledger_events",
                "account_profiles",
                "discovered_cases",
                "ledger_audit",
                "ledger_imports",
            )
        }

        # Fail after event insertion/projection work, at the audit write.
        self.db.execute(
            "CREATE TRIGGER fail_ledger_audit BEFORE INSERT ON ledger_audit "
            "BEGIN SELECT RAISE(ABORT,'simulated audit storage failure'); END"
        )
        new_file = "\n".join([lines[0], *lines[4:8]]) + "\n"
        with self.assertRaises(sqlite3.IntegrityError):
            self.import_file(new_file)
        self.db.execute("DROP TRIGGER fail_ledger_audit")

        after = {
            table: self.db.execute(
                f"SELECT COUNT(*) FROM {table} WHERE home='A'"
            ).fetchone()[0]
            for table in before
        }
        self.assertEqual(after, before)

    def test_conflicting_identity_is_rejected_without_partial_write(self):
        lines = HOME.strip().splitlines()
        initial = "\n".join([lines[0], lines[1]]) + "\n"
        self.import_file(initial)
        modified = lines[1].replace(",10000,", ",10001,")
        conflict = "\n".join([lines[0], modified]) + "\n"

        with self.assertRaisesRegex(ValueError, "Conflicting transaction ID"):
            self.import_file(conflict)
        count = self.db.execute(
            "SELECT COUNT(*) FROM ledger_events WHERE home='A'"
        ).fetchone()[0]
        self.assertEqual(count, 1)

    def test_incremental_discovery_emits_only_requested_new_cases(self):
        events, _ = collect([], HOME, "A", "A", "")
        full, _ = discover(events, "A")
        target, _ = discover(events, "A", candidate_ids={"ONWARD-1"})
        self.assertEqual(len(full), 9)
        self.assertEqual([case["seed"] for case in target], ["ONWARD-1"])
        self.assertEqual(
            target[0], next(case for case in full if case["seed"] == "ONWARD-1")
        )

    def test_canonical_rows_can_specify_a_distinct_receiving_currency(self):
        header = (
            "tx_id,event_time,observed_at,from_bank,from_account,to_bank,"
            "to_account,amount,currency,payment_rail,channel,received_amount,"
            "receiving_currency"
        )
        row = (
            "fx-1,2025-01-01T00:00:00Z,2025-01-01T00:01:00Z,"
            "A,source,B,target,10.50,USD,SWIFT,transfer,9.25,EUR"
        )
        event = parse(header + "\n" + row)[0]
        self.assertEqual(event["amount"], "10.50")
        self.assertEqual(event["currency"], "USD")
        self.assertEqual(event["received"], "9.25")
        self.assertEqual(event["receiving_currency"], "EUR")

    def test_ibm_currency_names_normalize_without_rejecting_legacy_labels(self):
        header = (
            "Timestamp,From Bank,Account,To Bank,Account,Amount Received,"
            "Receiving Currency,Amount Paid,Payment Currency,Payment Format,Is Laundering"
        )
        row = (
            "2022/09/01 00:00,001,A,002,B,90,US Dollar,100,Euro,Wire,0"
        )
        event = parse(header + "\n" + row)[0]
        self.assertEqual(event["currency"], "EUR")
        self.assertEqual(event["receiving_currency"], "USD")


if __name__ == "__main__":
    unittest.main()
