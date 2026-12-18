"""Authored synthetic counterexamples. Labels are evaluation metadata only."""
import csv
import io
from datetime import datetime, timedelta, timezone
from .ledger import FIELDS


def scenario(kind="cashback", variant=0):
    if kind not in {"cashback", "onward", "unverified", "cold_start", "salary", "merchant_settlement", "concealed"}:
        raise ValueError("Unknown synthetic scenario")
    day = datetime(2026, 11, 1, 12, tzinfo=timezone.utc) + timedelta(days=variant)
    rows = []
    account = "student-demo-" + str(variant)
    def row(tx, when, fa, ta, amount, channel="mobile", fb="A", tb="A", observed=None):
        rows.append([tx, when.isoformat(), (observed or when).isoformat(), fb, fa, tb, ta, str(amount), "INR", "UPI", channel])
    if kind != "cold_start":
        for d in range(30, 1, -1):
            when = day-timedelta(days=d)
            row(f"history-credit-{d}", when-timedelta(minutes=10), "family-demo", account, 150+variant)
            row(f"history-debit-{d}", when, account, "canteen-demo", 100+variant)
    if kind == "salary":
        row("target", day, account, "canteen-demo", 100+variant)
    else:
        for n in range(5):
            row(f"collection-{n}", day-timedelta(minutes=15-n), f"friend-{n}", account, 100+variant)
        for n in range(5):
            row("target" if n == 4 else f"promo-{n}", day+timedelta(minutes=n), account, f"new-recipient-{n}", 100+variant)
    if kind == "merchant_settlement":
        row("recipient-settlement", day+timedelta(minutes=8), "new-recipient-4", "supplier-demo", 95+variant)
    if kind in {"onward", "unverified"}:
        row("recipient-cashout", day+timedelta(minutes=8), "new-recipient-4", "ATM-demo", 95+variant, "ATM")
    stream = io.StringIO()
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(FIELDS)
    writer.writerows(rows)
    context = {"id": "synthetic-cashback", "version": 1, "type": "cashback", "bank": "A", "account": account,
               "currency": "INR", "rail": "UPI", "starts_at": day.isoformat(), "ends_at": (day+timedelta(hours=1)).isoformat(),
               "created_at": (day-timedelta(days=1)).isoformat(), "observed_at": (day-timedelta(hours=1)).isoformat(),
               "expires_at": (day+timedelta(days=1)).isoformat(), "status": "declared" if kind == "unverified" else "verified",
               "confidence": 1, "evidence_refs": ["SYNTHETIC-PROMO-TERMS-001"], "source": "Authored fictional UPI campaign",
               "reviewer": "Synthetic reviewer", "max_amount": 200+variant, "notes": "Fictional promotion for small payments to new beneficiaries. No real provider."}
    return {"csv": stream.getvalue(), "home": "A", "source": "A", "received": "", "target_id": "target",
            "as_of": (day+timedelta(minutes=10)).isoformat(), "contexts": [] if kind == "salary" else [context]}
