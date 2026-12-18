"""Run against a disposable workspace only; resets synthetic records."""
import json
import os
import time
from urllib.request import Request, urlopen

base = os.environ.get("SCRN_URL", "http://localhost:8000")
def call(method, *args):
    request = Request(base + "/api/workbench/" + method, data=json.dumps(args).encode(),
                      headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=20) as response:
        return json.load(response)

call("resetDemoState")
start = time.perf_counter()
case = call("runDemoScenario", "victim-to-cashout")["caseItem"]
bundle = call("getCaseDetail", case["id"])
seconds = time.perf_counter() - start
assert case["review_priority"] == "Urgent Review"
edges = {(t["from_account_id"],t["to_account_id"]) for t in bundle["transactions"]}
assert {("acct-7301","acct-9044"),("acct-9044","acct-4118"),("acct-9044","acct-6209")} <= edges
assert bundle["cashOuts"][0]["account_id"] == "acct-4118"
call("submitDisposition", dict(case_id=case["id"],action="Escalate",actor="Demo reviewer",rationale="Review the withdrawal evidence"))
assert call("getCaseDetail",case["id"])["caseItem"]["status"] == "Escalated"
request = call("recordEvidenceRequestAction", dict(
    case_id=case["id"],
    recommendation_id=case["id"] + ":beneficiary-ownership",
    action="Choose",
    rationale="Request missing beneficiary ownership context",
    actor="Demo reviewer",
))
assert request["action"]["provider"]
case_after_request = call("getCaseDetail",case["id"])["caseItem"]
assert case_after_request["evidence_request_actions"][0]["id"] == request["action"]["id"]
assert any(event["target_type"] == "evidence_request" for event in call("listAuditEvents"))
draft = call("createCandidateDraft",dict(title="Transfer fan-out",description="Count onward recipients",conditions=[dict(field="fanout_branch_count",operator=">=",value="2")],time_window="fixture",exclusions=[],evidence_requirements=["transfer"],rationale="Inspect multiple recipients",owner="Demo reviewer"))
def replay():
    return call("startReplay",dict(baseline_detector_id="CAND-BASE-01",candidate_detector_id=draft["id"],window_id="win-full-synthetic-24h"))["candidate_metrics"]
before = replay()
call("updateCandidateDraft",draft["id"],dict(conditions=[dict(field="fanout_branch_count",operator=">=",value="3")]))
after = replay()
assert case["id"] in before["matched_case_ids"] and case["id"] not in after["matched_case_ids"]
assert len(call("listReplayRuns")) >= 2
assert any(e["action"]=="Draft revised" for e in call("listAuditEvents"))
print(json.dumps(dict(assembly_seconds=round(seconds,3),before=before,after=after),indent=2))

from datetime import datetime
expected = {
    "victim-to-cashout": "Urgent Review",
    "benign-lookalike": "Standard Review",
    "shared-ip-noise": "Standard Review",
    "delayed-incident-report": "Elevated Review",
    "split-fanout-path": "Urgent Review",
}
for scenario, priority in expected.items():
    item = call("runDemoScenario", scenario)["caseItem"]
    assert item["review_priority"] == priority
    details = call("getCaseDetail",item["id"])
    evidence = {e["id"] for e in item["evidence_records"]}
    assert all(signal["source_evidence_ids"] and set(signal["source_evidence_ids"]) <= evidence
               for signal in item["signals"])
    sender = max((t for t in details["transactions"] if t["from_account_id"] == item["primary_account_id"]),
                 key=lambda t:t["amount_minor"])
    for withdrawal in details["cashOuts"]:
        delay = datetime.fromisoformat(withdrawal["observed_at"]) - datetime.fromisoformat(sender["event_time"])
        print(item["id"], withdrawal["status"], "visible after", delay.total_seconds(), "fixture seconds")
print("All five scenario priorities and all signal evidence references matched.")
