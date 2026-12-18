import hashlib
import json
from .ledger import parse, stamp
from .case_assembler import analyze, assemble, seconds


def collect_rows(existing, rows, home, source, received):
    """Reconcile parsed rows against stable transaction identities."""
    if not home.strip() or not source.strip():
        raise ValueError("Home and source bank are required")
    partner = home != source
    received = stamp(received) if partner else None
    if len(rows) > 10000:
        raise ValueError("Maximum 10,000 rows per import")
    by_id = {e["tx_id"]: e for e in existing}
    new = []
    skipped = duplicates = 0
    for row in rows:
        if source not in (row["from_bank"], row["to_bank"]):
            skipped += 1
            continue
        row.update(source_bank=source, source_observed_at=row["observed_at"])
        if partner:
            row["observed_at"] = max(row["observed_at"], received)
        key = row["tx_id"]
        if key in by_id:
            previous = by_id[key]
            # The same transaction can appear in both sending- and receiving-bank
            # exports. Reconcile by immutable fields; same-source replays must also
            # retain the source's original observation timestamp.
            same_source = row["source_bank"] == previous["source_bank"]
            immutable = (
                "event_time",
                "from_bank",
                "from_account",
                "to_bank",
                "to_account",
                "amount",
                "currency",
                "received",
                "receiving_currency",
                "payment_rail",
                "channel",
                "identity_method",
            )
            if (same_source and row["source_observed_at"] != previous["source_observed_at"]) or any(
                row[k] != previous[k] for k in immutable
            ):
                raise ValueError("Conflicting transaction ID: " + key)
            duplicates += 1
            continue
        by_id[key] = row
        new.append(row)
    disclosure_id = None
    if new:
        disclosure_material = json.dumps(
            {
                "home": home,
                "source": source,
                "received_at": received,
                "transaction_ids": sorted(row["tx_id"] for row in new),
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        disclosure_id = hashlib.sha256(disclosure_material.encode("utf-8")).hexdigest()[:20]
        for row in new:
            row["source_disclosure_id"] = disclosure_id
    return new, {
        "accepted": len(new),
        "out_of_scope": skipped,
        "duplicates": duplicates,
        "source_bank": source,
        "partner_received_at": received,
        "disclosure_id": disclosure_id,
        "source_attestation_status": (
            "CALLER_DECLARED_UNVERIFIED" if partner else "HOME_SOURCE_DECLARED_UNVERIFIED"
        ),
    }


def collect(existing, text, home, source, received):
    return collect_rows(existing, parse(text), home, source, received)

def discover(events, home, hours=24, candidate_ids=None):
    alerts, profiles, _ = analyze(events, candidate_ids=candidate_ids)
    cases = []
    # Both queues use the same candidate set. A case stays attached to its triggering debit.
    for a in sorted(alerts, key=lambda a: (-a["score"], a["observed_at"], a["seed"])):
        if a["account"][0] != home:
            continue
        a["id"] = "DISC-" + hashlib.sha256(a["seed"].encode()).hexdigest()[:16]
        cases.append(a)
    return cases, profiles


def detail(events, home, case, hours=24):
    index = {e["tx_id"]: e for e in events}
    trail = assemble(events, index[case["seed"]], hours)
    # Include trigger evidence (e.g. inbound to the sender) even on equal-time boundaries.
    related = {e["tx_id"]: e for e in trail}
    for key in case["evidence"]:
        related[key] = index[key]
    rows = sorted(related.values(), key=lambda e: (e["observed_at"], e["tx_id"]))
    # A historical event behind a later-received bridge becomes visible only when
    # the whole path is supported. Propagate the latest receipt along each path.
    from .case_assembler import sender, recipient, allocation, DAY
    from itertools import groupby

    seed = index[case["seed"]]
    account = sender(seed)
    receipt = seconds(seed["observed_at"])
    prior = [
        (seconds(e["observed_at"]), e)
        for e in events
        if account in (sender(e), recipient(e))
        and receipt - 30 * DAY <= seconds(e["observed_at"]) < receipt
    ]
    attribution = allocation(prior, account, seed, index[case["attribution_source"]])
    visible_at = {k: (index[k]["observed_at"], 0) for k in case["evidence"]}
    downstream = {case["seed"]}
    for reverse in (False, True):
        reachable = {
            sender(seed) if reverse else recipient(seed): (seed["observed_at"], 0)
        }
        ordered = sorted(
            trail, key=lambda e: (e["event_time"], e["tx_id"]), reverse=reverse
        )
        for when, group in groupby(ordered, key=lambda e: e["event_time"]):
            if (
                reverse
                and when > seed["event_time"]
                or not reverse
                and when < seed["event_time"]
            ):
                continue
            arrivals = {}
            for e in group:
                a, b = (
                    (recipient(e), sender(e)) if reverse else (sender(e), recipient(e))
                )
                if a not in reachable:
                    continue
                anchor_time, depth = reachable[a]
                at = (max(e["observed_at"], anchor_time), depth + 1)
                key = e["tx_id"]
                if not reverse:
                    downstream.add(key)
                visible_at[key] = min(visible_at.get(key, at), at)
                arrivals[b] = min(arrivals.get(b, at), at)
            for b, at in arrivals.items():
                reachable[b] = min(reachable.get(b, at), at)
    rows.sort(key=lambda e: (visible_at[e["tx_id"]], e["observed_at"], e["tx_id"]))
    rows = [{**e, "linked_at": visible_at[e["tx_id"]][0]} for e in rows]
    withdrawals = [
        e
        for e in rows
        if e["tx_id"] in downstream
        and e["channel"].lower() in {"atm", "cash-out", "cash withdrawal"}
    ]
    from .case_record import add_case_summary

    return add_case_summary({
        **case,
        "attribution": attribution,
        "events": rows,
        "external_banks": sorted(
            {b for e in rows for b in (e["from_bank"], e["to_bank"]) if b != home}
        ),
        "cashouts": [
            {
                "id": e["tx_id"],
                "event_time": e["event_time"],
                "observed_at": e["observed_at"],
                "lead_seconds": seconds(e["event_time"]) - seconds(case["observed_at"]),
            }
            for e in withdrawals
        ],
    }, home)
