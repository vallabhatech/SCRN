import ledger from "../../backend/services/ledger.py?raw";
import assembler from "../../backend/services/case_assembler.py?raw";
import discovery from "../../backend/services/discovery.py?raw";
import caseRecord from "../../backend/services/case_record.py?raw";

const indexURL = new URL("/runtime/pyodide-0.27.7/", self.location.origin).href;
async function start() {
  const { loadPyodide } = await import(
    /* @vite-ignore */ indexURL + "pyodide.mjs"
  );
  const py = await loadPyodide({ indexURL });
  py.FS.mkdirTree("/home/pyodide/backend/services");
  for (const [path, contents] of Object.entries({
    __init__: "",
    "services/__init__": "",
    "services/ledger": ledger,
    "services/case_assembler": assembler,
    "services/discovery": discovery,
    "services/case_record": caseRecord,
  })) {
    py.FS.writeFile("/home/pyodide/backend/" + path + ".py", contents);
  }
  py.runPython(`
import json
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
    home = q["home"]
    if q.get("workspace") is not None:
        workspaces[home] = q["workspace"]
    state = workspaces.setdefault(home, {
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
            new_cases, _ = discover(
                events + new,
                home,
                candidate_ids={event["tx_id"] for event in new},
            )
            known_case_ids = {case["id"] for case in cases}
            cases.extend(
                case for case in new_cases if case["id"] not in known_case_ids
            )
            cases.sort(
                key=lambda case: (-case["score"], case["observed_at"], case["seed"])
            )
            events = events + new
            workspaces[home] = (events, cases, audit + [receipt])
        return receipt
    if q["op"] == "detail":
        case = next(c for c in cases if c["id"] == q["id"])
        return detail(events, home, case)
    return {"cases": cases, "audit": audit}
            discovered, _ = discover(events, home)
            discovered_ids = {item["id"] for item in discovered}
            by_id = {}
            now = datetime.now(timezone.utc).isoformat()
            reason = "PARTNER_DISCLOSURE" if receipt["partner_received_at"] else "LEDGER_IMPORT"
            for previous in cases:
                active = previous["id"] in discovered_ids
                by_id[previous["id"]] = dict(previous, active=active)
                if not active:
                    snapshot = detail(events, home, previous)
                    snapshot["active"] = False
                    history = revisions.get(previous["id"], [])
                    next_revision = append_case_revision(history, snapshot, now, "RETRACE")
                    if next_revision is not None:
                        revisions[previous["id"]] = history + [next_revision]
            for item in discovered:
                by_id[item["id"]] = dict(item, active=True)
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
    workspaces[home] = state
    return {"value": value, "workspace": state}
`);
  return py;
}
let runtime: ReturnType<typeof start> | undefined;
self.onmessage = async ({ data }) => {
  try {
    const py = await (runtime ??= start().catch((error) => {
      runtime = undefined;
      throw error;
    }));
    py.globals.set("request_json", JSON.stringify(data));
    const response = JSON.parse(
      py.runPython("json.dumps(dispatch(json.loads(request_json)))"),
    );
    self.postMessage(response);
  } catch (error) {
    self.postMessage({
      error: String(error).split("\n").filter(Boolean).at(-1),
    });
  }
};
