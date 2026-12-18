"""V3 shadow scoring. Pure Python, shared by FastAPI and the browser runtime.

No labels, occupations or model predictions enter this module. Scores are review
indices, not probabilities. Supplied evidence is synthetic/caller-declared.
"""
from collections import Counter
from datetime import datetime
from hashlib import sha256
import json
from math import isfinite
from statistics import median

from .ledger import stamp
from .case_assembler import analyze, sender, recipient, seconds, DAY

CONFIG = {"version": "v3-shadow-1", "amount": 20, "frequency": 20,
          "novelty": 10, "timing": 10, "recipient_fan_in": 15,
          "onward": 45, "cashout": 60, "context_cap": 35, "review_threshold": 30}
CONTEXT_TYPES = {"cashback", "college_collection", "shared_expenses", "merchant_settlement",
                 "salary", "festival", "travel", "subscription", "payroll", "refund", "temporary_change"}


def validate_config(config=None):
    c = dict(CONFIG if config is None else config)
    if set(c) != set(CONFIG) or not isinstance(c["version"], str) or not c["version"].strip():
        raise ValueError("Provide a complete versioned scoring configuration")
    for k, v in c.items():
        if k != "version" and (isinstance(v, bool) or not isinstance(v, (float, int)) or not isfinite(v) or not 0 <= v <= 100):
            raise ValueError("Weights and threshold must be finite values from 0 to 100")
    if c["review_threshold"] <= 0:
        raise ValueError("Review threshold must be positive")
    return c


def validate_context(raw):
    c = dict(raw)
    required = {"id", "version", "type", "bank", "account", "currency", "rail", "starts_at", "ends_at",
                "created_at", "observed_at", "expires_at", "status", "confidence", "evidence_refs", "source", "max_amount"}
    if not required <= c.keys():
        raise ValueError("Context record is missing required fields")
    for key in ("id", "bank", "account", "currency", "rail", "source"):
        if not isinstance(c[key], str) or not c[key].strip() or len(c[key]) > 200:
            raise ValueError("Invalid context identity or source")
    if type(c["version"]) is not int or c["version"] < 1 or c["type"] not in CONTEXT_TYPES:
        raise ValueError("Invalid context version or type")
    if c["status"] not in {"verified", "declared", "rejected"}:
        raise ValueError("Invalid verification status")
    for key in ("confidence", "max_amount"):
        if isinstance(c[key], bool) or not isinstance(c[key], (int, float)) or not isfinite(c[key]):
            raise ValueError("Invalid context numeric value")
    if not 0 <= c["confidence"] <= 1 or not 0 <= c["max_amount"] <= 1e18:
        raise ValueError("Invalid context confidence or amount cap")
    if not isinstance(c["evidence_refs"], list) or any(not isinstance(x, str) or not x.strip() or len(x) > 200 for x in c["evidence_refs"]):
        raise ValueError("Evidence references must be nonempty strings")
    if c["status"] == "verified" and (not c["evidence_refs"] or not str(c.get("reviewer", "")).strip()):
        raise ValueError("Verified context requires evidence references and a reviewer label")
    for key in ("starts_at", "ends_at", "created_at", "observed_at", "expires_at"):
        c[key] = stamp(c[key])
    if c["starts_at"] > c["ends_at"] or c["created_at"] > c["observed_at"] or c["expires_at"] < c["observed_at"]:
        raise ValueError("Invalid context chronology")
    return c


def context_at(records, target, as_of):
    latest = {}
    identities = {}
    for raw in records:
        c = validate_context(raw)
        identity = (c['id'], c['version'])
        if identity in identities and identities[identity] != c:
            raise ValueError('Conflicting context version')
        identities[identity] = c
        # Context submitted/received later must not rewrite earlier decisions.
        if c["observed_at"] > as_of:
            continue
        key = c["id"]
        if key not in latest or c["version"] > latest[key]["version"]:
            latest[key] = c
    matched, ignored = [], []
    for c in latest.values():
        eligible = (c["status"] == "verified" and c["bank"] == target["from_bank"]
                    and c["account"] == target["from_account"] and c["currency"] == target["currency"]
                    and c["rail"].casefold() == target["payment_rail"].casefold()
                    and c["starts_at"] <= target["event_time"] <= c["ends_at"]
                    and as_of <= c["expires_at"] and float(target["amount"]) <= c["max_amount"])
        (matched if eligible else ignored).append(c)
    return matched, ignored


def build_profile(events, account, cutoff):
    t = seconds(cutoff)
    available = [e for e in events if sender(e) != recipient(e) and account in (sender(e), recipient(e))
                 and t - 90 * DAY <= seconds(e["observed_at"]) < t and seconds(e["event_time"]) < t]
    # Quarantine the latest 24h so a burst cannot immediately redefine normal.
    baseline = [e for e in available if seconds(e["observed_at"]) < t - DAY]
    outgoing = [e for e in baseline if sender(e) == account]
    amounts = sorted(float(e["amount"]) for e in outgoing)
    m = median(amounts) if amounts else None
    mad = median([abs(x - m) for x in amounts]) if amounts else None
    days = len({e["event_time"][:10] for e in outgoing})
    confidence = round(min(1, len(outgoing) / 20) * min(1, days / 7), 3)
    keys = [e["tx_id"] for e in baseline]
    windows = {}
    for name, span in (("30m", 1800), ("24h", DAY), ("7d", 7*DAY), ("30d", 30*DAY), ("90d", 90*DAY)):
        rows = [e for e in available if seconds(e["event_time"]) >= t-span]
        incoming = [e for e in rows if recipient(e) == account]
        out = [e for e in rows if sender(e) == account]
        windows[name] = {"incoming_count": len(incoming), "outgoing_count": len(out),
                         "incoming_amount": sum(float(e["received"]) for e in incoming),
                         "outgoing_amount": sum(float(e["amount"]) for e in out),
                         "distinct_senders": len({sender(e) for e in incoming}),
                         "distinct_recipients": len({recipient(e) for e in out})}
    recent = [float(e["amount"]) for e in available if sender(e) == account and seconds(e["event_time"]) >= t-7*DAY]
    return {"account": list(account), "as_of": cutoff, "profile_version": sha256(json.dumps([account, cutoff, sorted(keys)]).encode()).hexdigest()[:16],
            "median": m, "mad": mad, "p90": amounts[int((len(amounts)-1)*.9)] if amounts else None,
            "history_count": len(baseline), "outgoing_count": len(outgoing), "active_days": days,
            "history_days": round((t-min(seconds(e["event_time"]) for e in baseline))/DAY, 1) if baseline else 0,
            "confidence": confidence, "regular_hours_utc": sorted({datetime.fromisoformat(e["event_time"]).hour for e in outgoing}),
            "active_weekdays": sorted({datetime.fromisoformat(e["event_time"]).weekday() for e in outgoing}),
            "beneficiaries": [list(k) for k in sorted({recipient(e) for e in outgoing})],
            "recurring_beneficiaries": [list(k) for k,v in Counter(recipient(e) for e in outgoing).items() if v >= 3],
            "windows": windows, "evidence_refs": keys, "missing": [] if confidence >= .5 else ["insufficient_individual_baseline"],
            "drift": "recent_median_shift" if m and len(recent) >= 5 and abs(median(recent)-m) > 3*max(mad, m*.1, 1) else "not_established",
            "baseline_policy": "90d window; latest 24h quarantined; no automatic learned updates"}


def assess(events, target_id, home, as_of, contexts=(), config=None):
    c = validate_config(config)
    as_of = stamp(as_of)
    visible = sorted([e for e in events if e["observed_at"] <= as_of and e["event_time"] <= as_of], key=lambda e: (e["observed_at"], e["tx_id"]))
    target = next((e for e in visible if e["tx_id"] == target_id), None)
    if not target or target["from_bank"] != home:
        raise ValueError("Select a visible home-bank debit")
    a, b = sender(target), recipient(target)
    # Both profiles are frozen immediately before the debit's observation.
    prior = [e for e in visible if e["observed_at"] < target["observed_at"]]
    sp, rp = build_profile(prior, a, target["observed_at"]), build_profile(prior, b, target["observed_at"])
    _, _, legacy = analyze(visible)
    v1, v2 = legacy[target_id]
    parts = []
    def add(code, points, refs, kind="behavior"):
        if points > 0:
            parts.append({"code": code, "points": round(points, 2), "evidence_refs": sorted(set(refs)), "kind": kind})
    sufficient = sp["confidence"] >= .5
    if a != b and sufficient:
        deviation = (float(target["amount"])-sp["median"]) / max(1, sp["mad"]*1.4826, sp["median"]*.1)
        if deviation > 3:
            add("SENDER_AMOUNT_DEVIATION", c["amount"], [target_id, *sp["evidence_refs"]])
        recent = [e for e in prior if sender(e) == a and seconds(target["event_time"])-1800 <= seconds(e["event_time"]) <= seconds(target["event_time"])]
        # Compare this burst to the largest historical half-hour bucket.
        baseline_rows = [e for e in prior if e["tx_id"] in sp["evidence_refs"] and sender(e) == a]
        typical = max(Counter(int(seconds(e["event_time"])//1800) for e in baseline_rows).values(), default=1)
        if len(recent)+1 > max(3, typical*2):
            add("SENDER_FREQUENCY_SHIFT", c["frequency"], [target_id, *[e["tx_id"] for e in recent]])
        if list(b) not in sp["beneficiaries"]:
            add("NEW_BENEFICIARY", c["novelty"], [target_id])
        if datetime.fromisoformat(target["event_time"]).hour not in sp["regular_hours_utc"]:
            add("UNUSUAL_HOUR", c["timing"], [target_id])
    # Only visible disclosed network records; no inferred access to partner history.
    onward = [e for e in visible if e["tx_id"] != target_id and sender(e) == b and recipient(e) != b
              and float(e["amount"]) > 0 and float(target["received"]) > 0
              and target["event_time"] < e["event_time"]
              and seconds(e["event_time"])-seconds(target["event_time"]) <= 1800]
    cash = [e for e in onward if e["channel"].lower() in {"atm", "cash-out", "cash withdrawal"}]
    if a != b and onward:
        add("OBSERVED_RECIPIENT_ONWARD", c["onward"], [target_id, *[e["tx_id"] for e in onward]], "network")
    if a != b and cash:
        add("OBSERVED_CASHOUT", c["cashout"], [target_id, *[e["tx_id"] for e in cash]], "network")
    if rp["confidence"] >= .5 and rp["windows"]["30m"]["distinct_senders"] >= 4:
        add("RECIPIENT_FAN_IN", c["recipient_fan_in"], [e["tx_id"] for e in prior if recipient(e) == b and seconds(e["event_time"]) >= seconds(target["event_time"])-1800])
    matches, ignored = context_at(contexts, target, as_of)
    behavioral = sum(p["points"] for p in parts if p["kind"] == "behavior")
    network = sum(p["points"] for p in parts if p["kind"] == "network")
    # Context cannot reduce independently supported network risk. Only frequency
    # and new-beneficiary components are explained by cashback-like contexts.
    explainable = sum(p["points"] for p in parts if p["code"] in {"SENDER_FREQUENCY_SHIFT", "NEW_BENEFICIARY"})
    supported = [x for x in matches if x["type"] in {"cashback", "college_collection", "shared_expenses"}]
    relief = min(explainable, c["context_cap"]) * max((x["confidence"] for x in supported), default=0)
    suspicion = min(100, behavioral + network)
    priority = min(100, max(network, behavioral + network - relief))
    gaps = ["Partner history is limited to disclosed records"] if b[0] != home else []
    if not sufficient:
        gaps.append("Sender baseline insufficient: behavioral scoring abstains")
    if rp["confidence"] < .5:
        gaps.append("Recipient baseline insufficient")
    uncertainty = round(1-(sp["confidence"]+rp["confidence"])/2, 3)
    return {"transaction_id": target_id, "as_of": as_of, "mode": "shadow", "configuration": c,
            "v1": {"score": v1, "review": v1 >= 1}, "v2": {"score": v2, "review": v2 >= 4},
            "v3": {"suspicion": suspicion, "priority": round(priority, 2), "review": priority >= c["review_threshold"],
                   "evidence_strength": "observed_network" if network else "behavioral_only" if parts else "insufficient_or_no_deviation",
                   "uncertainty": uncertainty, "sender_uncertainty": 1-sp["confidence"], "recipient_uncertainty": 1-rp["confidence"],
                   "urgency": "cashout_observed_review_now" if cash else "review_onward_evidence" if onward else "routine",
                   "abstained": not sufficient and not network, "context_relief": round(relief,2)},
            "sender_profile": sp, "recipient_profile": rp, "components": parts,
            "contexts_matched": matches, "contexts_ignored": ignored,
            "counterfactual": {"priority_without_context": suspicion, "priority_with_context": round(priority,2)},
            "network": {"onward_refs": [e["tx_id"] for e in onward], "cashout_refs": [e["tx_id"] for e in cash],
                        "scope": "one-hop forward, 30 minutes, strictly increasing event time"},
            "evidence_gaps": gaps, "recommendation": "Human review; request source attestation and missing recipient history. No payment action.",
            "limitations": ["Scores are not fraud probabilities", "Context verification is a synthetic reviewer assertion, not bank attestation",
                            "Provisional weights, not calibrated or validated on real customers", "V1/V2 retain their original scoring scales"]}
