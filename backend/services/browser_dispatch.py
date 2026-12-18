import json
from copy import deepcopy
from datetime import datetime, timezone
from backend.services.discovery import collect, discover, detail
from backend.services.case_record import (
    append_case_revision,
    append_review_event,
    attach_case_record,
    queue_case_record,
)

workspaces = {}

def dispatch(q):
    if q["op"] == "contextual":
        from .contextual_request import evaluate_request
        from .contextual_demo import scenario
        payload = scenario(q["scenario"]) if q.get("scenario") else q["payload"]
        if q.get("without_context"):
            payload = dict(payload, contexts=[])
        return {"value": {"assessment": evaluate_request(payload), "input": payload}}
    home = q["home"]
    state = deepcopy(q.get("workspace") or {
        "events": [], "cases": [], "audit": [], "reviews": {}, "revisions": {}
    })
    events = state.get("events", [])
    cases = state.get("cases", [])
    audit = state.get("audit", [])
    reviews = state.get("reviews", {})
    revisions = state.get("revisions", {})
    op = q["op"]

    if op == "compare":
        rows, _ = collect([], q["text"], home, home, "")
        value = discover(rows, home)[0]
    elif op == "import":
        new, receipt = collect(events, q["text"], home, q["source"], q["received"])
        if new:
            events = events + new
            discovered, _ = discover(events, home, candidate_ids={r["tx_id"] for r in new})
            by_id = {item["id"]: item for item in cases}
            for item in discovered:
                by_id.setdefault(item["id"], dict(item, active=True))
            now = datetime.now(timezone.utc).isoformat()
            reason = "PARTNER_DISCLOSURE" if receipt["partner_received_at"] else "LEDGER_IMPORT"
            for item in by_id.values():
                snapshot = detail(events, home, item)
                snapshot["active"] = True
                history = revisions.get(item["id"], [])
                next_revision = append_case_revision(history, snapshot, now, reason)
                if next_revision is not None:
                    revisions[item["id"]] = history + [next_revision]
            cases = list(by_id.values())
            audit = audit + [receipt]
        value = receipt
    elif op == "queue":
        enriched = [
            queue_case_record(
                item, reviews.get(item["id"], []), revisions.get(item["id"], [])
            )
            for item in cases
        ]
        value = {"cases": sorted(enriched, key=lambda item: (-item["score"], item["id"])),
                 "audit": audit}
    elif op == "detail":
        case = next(item for item in cases if item["id"] == q["id"])
        snapshot = detail(events, home, case)
        value = attach_case_record(
            snapshot, reviews.get(case["id"], []), revisions.get(case["id"], [])
        )
    elif op == "review":
        case = next(item for item in cases if item["id"] == q["id"])
        snapshot = detail(events, home, case)
        history = reviews.get(case["id"], [])
        event = append_review_event(
            history, q["review"], snapshot, datetime.now(timezone.utc).isoformat()
        )
        reviews[case["id"]] = history + [event]
        value = attach_case_record(snapshot, reviews[case["id"]], revisions.get(case["id"], []))
    else:
        raise ValueError("Unknown ledger operation")

    state = {
        "events": events,
        "cases": cases,
        "audit": audit,
        "reviews": reviews,
        "revisions": revisions,
    }
    return {"value": value, "workspace": state}
