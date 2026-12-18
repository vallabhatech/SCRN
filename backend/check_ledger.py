"""HTTP/database contract. Uses an isolated bank namespace, safe to repeat."""

import json, os, uuid
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from urllib.parse import urlencode

base = os.getenv("SCRN_URL", "http://localhost:8000")
bank = "A-" + uuid.uuid4().hex
root = Path(__file__).resolve().parents[1]


def req(path, data=None, **query):
    q = urlencode(dict(home=bank, **query))
    r = Request(
        base + path + "?" + q,
        data=data.encode() if data else None,
        headers={"Content-Type": "text/csv"},
    )
    with urlopen(r, timeout=30) as f:
        return json.load(f)


def req_json(path, payload, **query):
    q = urlencode(dict(home=bank, **query))
    r = Request(
        base + path + "?" + q,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urlopen(r, timeout=30) as f:
        return json.load(f)


home = (root / "public/examples/home.csv").read_text().replace(",A,", "," + bank + ",")
partner = (root / "public/examples/partner.csv").read_text()


def upload(csv, source, received_at=""):
    return req("/api/ingest/csv", csv, source=source, received_at=received_at)


assert upload(home, bank)["accepted"] == 22
assert upload(home, bank)["duplicates"] == 22
assert len(req("/api/discovery-compare", home)) == 9
queue = req("/api/discovery")
assert len(queue["audit"]) == 1
case = next(c for c in queue["cases"] if c["behavioral"])
path = "/api/discovery/" + case["id"]
before = req(path)
assert before["data_revision"] == 1
assert before["review"]["revision"] == 0
assert any(claim["basis"] == "hypothesis" for claim in before["claims"])
review_path = path + "/review"
saved = req_json(
    review_path,
    {
        "expected_revision": 0,
        "actor": "Integration Analyst",
        "action": "Escalate",
        "rationale": "Request a verified partner response before closing.",
        "evidence_refs": [case["evidence"][0]],
        "hypothesis": "The visible payment chain may have an undisclosed cash-out.",
    },
)
assert saved["review"]["revision"] == 1
assert saved["review"]["history"][0]["actor"] == "Integration Analyst"
try:
    req_json(
        review_path,
        {
            "expected_revision": 0,
            "actor": "Second Analyst",
            "action": "Dismiss",
            "rationale": "This stale decision must not replace the first.",
            "evidence_refs": [case["evidence"][0]],
        },
    )
except HTTPError as e:
    assert e.code == 409
else:
    raise AssertionError("Stale review revision was accepted")
try:
    upload(home.replace(",8000,", ",7999,"), bank)
except HTTPError as e:
    assert e.code == 422
else:
    raise AssertionError("Conflicting import accepted")
assert upload(home, bank)["duplicates"] == 22
unchanged = req(path)
assert unchanged["review"]["revision"] == 1
assert unchanged["review"]["history"][0]["actor"] == "Integration Analyst"
assert unchanged["data_revision"] == 1
assert upload(partner, "B", "2025-05-08T17:44:00Z")["accepted"] == 1
assert len(req("/api/discovery")["audit"]) == 2
r = req(path)
assert r["cashouts"][0]["lead_seconds"] == 540 and r["events"][-1]["source_bank"] == "B"
assert r["review"]["revision"] == 1
assert [revision["revision"] for revision in r["revision_history"]] == [1, 2]
assert r["disclosures"][0]["attestation_status"] == "CALLER_DECLARED_UNVERIFIED"
print(
    "Persisted 22 home records and one later partner response; retry, rollback, queue, replay and audit passed."
)
