import unittest
from pathlib import Path
from backend.services.discovery import collect, detail, discover
from backend.services.ledger import parse, IBM
from backend.services.case_record import (
    RevisionConflict,
    append_case_revision,
    append_review_event,
)

ROOT = Path(__file__).resolve().parents[1]
HOME = (ROOT / "public/examples/home.csv").read_text()
PARTNER = (ROOT / "public/examples/partner.csv").read_text()
RESPONSE = "2025-05-08T17:44:00Z"


class LedgerTest(unittest.TestCase):
    def setUp(self):
        self.events, self.receipt = collect([], HOME, "A", "A", "")
        self.cases, self.profiles = discover(self.events, "A")
        self.seed = next(c for c in self.cases if c["behavioral"])

    def test_import_scope_labels_and_idempotence(self):
        new, receipt = collect(self.events, HOME, "A", "A", "")
        self.assertFalse(new)
        self.assertEqual(receipt["duplicates"], 22)
        self.assertFalse(collect([], PARTNER, "A", "A", "")[0])
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            collect(self.events, HOME.replace(",8000,", ",7999,"), "A", "A", "")
        with self.assertRaises(ValueError):
            parse(HOME.replace("tx_id", "case_id"))
        with self.assertRaises(ValueError):
            parse(HOME.replace("tx_id", "tx_id,is_laundering"))
        header = ",".join(IBM)
        raw = "2022/09/01 00:00,001,A,002,B,90,EUR,100,USD,Wire,"
        a = parse(header + "\n" + raw + "1")[0]
        self.assertEqual(a, parse(header + "\n" + raw + "0")[0])
        self.assertEqual(
            (a["amount"], a["currency"], a["received"], a["receiving_currency"]),
            ("100", "USD", "90", "EUR"),
        )

    def test_policy_and_historical_consistency(self):
        self.assertEqual(len(self.cases), 9)
        self.assertEqual(
            [c["seed"] for c in self.cases if c["behavioral"]], ["ONWARD-1"]
        )
        self.assertEqual(self.seed["profile"]["fan_in_z"], 4)
        clinic = next(c for c in self.cases if c["seed"] == "CL-8-OUT")
        self.assertEqual(clinic["profile"]["fan_in_z"], 0)
        self.assertFalse(clinic["behavioral"])
        self.assertEqual(
            self.profiles[("A", "Clinic", "INR")]["rolling_30d_inflow_count"], 8
        )
        a = detail(self.events, "A", self.seed)["attribution"]
        self.assertEqual(a["min_tainted_share"], 0)
        self.assertEqual(a["max_tainted_share"], 0.225)
        self.assertAlmostEqual(a["pro_rata_share"], 45000 / 245100)
        self.assertEqual(a["fifo_share"], 0.225)

    def test_order_visibility_and_delayed_partner(self):
        self.assertEqual(self.cases, discover(self.events[::-1], "A")[0])
        self.assertFalse(detail(self.events, "A", self.seed)["cashouts"])
        new, receipt = collect(self.events, PARTNER, "A", "B", RESPONSE)
        self.assertEqual(receipt["accepted"], 1)
        case = discover(self.events + new, "A")[0][0]
        self.assertEqual(case, self.seed)
        cashout = detail(self.events + new, "A", case)["cashouts"][0]
        self.assertEqual(cashout["lead_seconds"], 540)
        self.assertEqual(cashout["observed_at"], "2025-05-08T17:44:00.000000+00:00")
        self.assertFalse(
            discover(
                [e for e in self.events if e["observed_at"] < case["observed_at"]], "A"
            )[0][0]["behavioral"]
        )
        tie = [
            (
                dict(r, observed_at=case["observed_at"])
                if r["tx_id"].startswith("PAY-")
                else r
            )
            for r in self.events
        ]
        self.assertFalse(any(c["seed"] == "ONWARD-1" for c in discover(tie, "A")[0]))

    def test_practitioner_counterexample_01_partner_disclosure_boundary(self):
        # Provisional synthetic case: this guards the boundary; it is not a claim
        # about the fields or disclosure obligations of any real bank.
        before = detail(self.events, "A", self.seed)
        self.assertEqual(before["cashouts"], [])
        self.assertFalse(any(row["source_bank"] == "B" for row in before["events"]))

        new, receipt = collect(self.events, PARTNER, "A", "B", RESPONSE)
        self.assertEqual(receipt["accepted"], 1)
        self.assertEqual(receipt["partner_received_at"], "2025-05-08T17:44:00.000000+00:00")

        after = detail(self.events + new, "A", self.seed)
        partner_rows = [row for row in after["events"] if row["source_bank"] == "B"]
        self.assertEqual([row["tx_id"] for row in partner_rows], ["B-ATM-1"])
        self.assertEqual(
            partner_rows[0]["source_observed_at"],
            "2025-05-08T17:19:00.000000+00:00",
        )
        self.assertEqual(
            partner_rows[0]["observed_at"],
            "2025-05-08T17:44:00.000000+00:00",
        )
        self.assertEqual(
            partner_rows[0]["linked_at"],
            "2025-05-08T17:44:00.000000+00:00",
        )
        self.assertEqual(after["cashouts"][0]["observed_at"], partner_rows[0]["observed_at"])

    def test_practitioner_counterexample_02_recurring_clinic_settlement(self):
        # Provisional synthetic benign lookalike, awaiting practitioner validation.
        clinic = next(c for c in self.cases if c["seed"] == "CL-8-OUT")
        self.assertTrue(clinic["fixed"])
        self.assertFalse(clinic["behavioral"])
        self.assertAlmostEqual(clinic["ratio"], 0.8)
        self.assertEqual(clinic["profile"]["fan_in_z"], 0)
        self.assertEqual(clinic["profile"]["burst_senders"], 1)
        self.assertEqual(
            self.profiles[("A", "Clinic", "INR")]["rolling_30d_inflow_count"], 8
        )

    def test_late_bridge_hides_downstream_record(self):
        # A bank B response discloses an earlier cash-out; a second later response
        # supplies the connecting debit. The cash-out belongs to this trail only then.
        first = PARTNER.replace("Transit", "Elsewhere")
        second = (
            PARTNER.replace("B-ATM-1", "B-BRIDGE")
            .replace("17:19", "17:17")
            .replace("ATM-14", "Elsewhere")
            .replace(",ATM,ATM", ",IMPS,transfer")
        )
        n1, _ = collect(self.events, first, "A", "B", RESPONSE)
        self.assertFalse(detail(self.events + n1, "A", self.seed)["cashouts"])
        n2, _ = collect(self.events + n1, second, "A", "B", "2025-05-08T18:00:00Z")
        trail = detail(self.events + n1 + n2, "A", self.seed)
        row = next(r for r in trail["events"] if r["tx_id"] == "B-ATM-1")
        ids = [r["tx_id"] for r in trail["events"]]
        self.assertLess(ids.index("B-BRIDGE"), ids.index("B-ATM-1"))
        self.assertLess(row["observed_at"], row["linked_at"])
        self.assertEqual(row["linked_at"], n2[0]["observed_at"])

    def test_alert_after_cashout(self):
        late = [
            (
                dict(e, observed_at="2025-05-08T17:30:00.000000+00:00")
                if e["tx_id"] == "ONWARD-1"
                else e
            )
            for e in self.events
        ]
        new, _ = collect(late, PARTNER, "A", "B", RESPONSE)
        c = next(c for c in discover(late + new, "A")[0] if c["seed"] == "ONWARD-1")
        d = detail(late + new, "A", c)
        self.assertEqual(d["cashouts"][0]["lead_seconds"], -660)

    def test_currency_scope_and_zero(self):
        change = [
            (
                dict(r, currency="USD", receiving_currency="USD")
                if r["tx_id"] == "ONWARD-1"
                else r
            )
            for r in self.events
        ]
        self.assertFalse(any(c["seed"] == "ONWARD-1" for c in discover(change, "A")[0]))
        zeros = [
            dict(r, amount="0") if r["tx_id"] == "ONWARD-1" else r for r in self.events
        ]
        self.assertFalse(any(c["seed"] == "ONWARD-1" for c in discover(zeros, "A")[0]))


    def test_partner_disclosure_provenance_and_claims(self):
        before = detail(self.events, "A", self.seed)
        self.assertTrue(before["claims"])
        self.assertTrue(
            all(claim["evidence_refs"] for claim in before["claims"])
        )
        self.assertTrue(
            any(claim["basis"] == "hypothesis" for claim in before["claims"])
        )
        new, receipt = collect(self.events, PARTNER, "A", "B", RESPONSE)
        self.assertEqual(receipt["source_attestation_status"], "CALLER_DECLARED_UNVERIFIED")
        self.assertTrue(receipt["disclosure_id"])
        after = detail(self.events + new, "A", self.seed)
        self.assertEqual(len(after["disclosures"]), 1)
        disclosure = after["disclosures"][0]
        self.assertEqual(disclosure["disclosure_id"], receipt["disclosure_id"])
        self.assertEqual(disclosure["source_bank"], "B")
        self.assertEqual(disclosure["received_at"], RESPONSE.replace("Z", ".000000+00:00"))
        self.assertEqual(disclosure["attestation_status"], "CALLER_DECLARED_UNVERIFIED")
        self.assertEqual(disclosure["transaction_ids"], ["B-ATM-1"])

    def test_review_events_are_actor_attributed_and_optimistic(self):
        record = detail(self.events, "A", self.seed)
        evidence_ref = record["evidence"][0]
        first = append_review_event(
            [],
            {
                "expected_revision": 0,
                "actor": "Analyst A",
                "action": "Escalate",
                "rationale": "Escalate for independent partner verification.",
                "evidence_refs": [evidence_ref],
                "hypothesis": "The timing may indicate onward movement; confirm with source records.",
            },
            record,
            "2025-05-08T18:00:00+00:00",
        )
        self.assertEqual(first["revision"], 1)
        self.assertEqual(first["state"], "Escalated")
        self.assertEqual(first["actor_status"], "CALLER_DECLARED_UNVERIFIED")
        with self.assertRaises(RevisionConflict):
            append_review_event(
                [first],
                {
                    "expected_revision": 0,
                    "actor": "Analyst B",
                    "action": "Dismiss",
                    "rationale": "Attempt to save a stale decision.",
                    "evidence_refs": [evidence_ref],
                },
                record,
                "2025-05-08T18:01:00+00:00",
            )
        second = append_review_event(
            [first],
            {
                "expected_revision": 1,
                "actor": "Analyst B",
                "action": "Dismiss",
                "rationale": "Independent review found insufficient support.",
                "evidence_refs": [evidence_ref],
            },
            record,
            "2025-05-08T18:02:00+00:00",
        )
        self.assertEqual(second["revision"], 2)
        self.assertEqual(second["state"], "Dismissed")
        self.assertEqual(first["state"], "Escalated")
        with self.assertRaisesRegex(ValueError, "Unknown evidence"):
            append_review_event(
                [second],
                {
                    "expected_revision": 2,
                    "actor": "Analyst C",
                    "action": "Confirm",
                    "rationale": "This reference was not part of the case.",
                    "evidence_refs": ["NOT-A-RECORD"],
                },
                record,
                "2025-05-08T18:03:00+00:00",
            )

    def test_review_payload_rejects_malformed_types(self):
        record = detail(self.events, "A", self.seed)
        base = {
            "expected_revision": 0,
            "actor": "Analyst",
            "action": "Escalate",
            "rationale": "This review includes a valid rationale.",
            "evidence_refs": [record["evidence"][0]],
        }
        for field, invalid in (
            ("actor", None),
            ("action", []),
            ("rationale", {"text": "not a string"}),
            ("hypothesis", ["not a string"]),
        ):
            submission = {**base, field: invalid}
            with self.subTest(field=field):
                with self.assertRaises(ValueError):
                    append_review_event(
                        [], submission, record, "2025-05-08T18:04:00+00:00"
                    )

    def test_case_revisions_append_only_when_evidence_changes(self):
        first_detail = detail(self.events, "A", self.seed)
        first_revision = append_case_revision(
            [], first_detail, "2025-05-08T17:30:00+00:00", "LEDGER_IMPORT"
        )
        self.assertEqual(first_revision["revision"], 1)
        self.assertIsNone(
            append_case_revision(
                [first_revision], first_detail, "2025-05-08T17:35:00+00:00", "RETRACE"
            )
        )
        new, _ = collect(self.events, PARTNER, "A", "B", RESPONSE)
        later_detail = detail(self.events + new, "A", self.seed)
        second_revision = append_case_revision(
            [first_revision], later_detail, RESPONSE, "PARTNER_DISCLOSURE"
        )
        self.assertEqual(second_revision["revision"], 2)
        self.assertEqual(first_revision["reason"], "LEDGER_IMPORT")
        self.assertNotEqual(first_revision["snapshot_hash"], second_revision["snapshot_hash"])
