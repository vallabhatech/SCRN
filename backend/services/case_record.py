"""Append-only investigator case records and optimistic review concurrency."""

import hashlib
import json


class RevisionConflict(ValueError):
    """Raised when a reviewer submits against a stale case revision."""


DISPOSITION_STATES = {
    "Confirm": "Confirmed",
    "Dismiss": "Dismissed",
    "Escalate": "Escalated",
    "Need more information": "More Info Requested",
}
REVIEW_ACTIONS = set(DISPOSITION_STATES) | {"Assign", "Unassign"}


def add_case_summary(record, home):
    """Attach evidence-linked claims and source-level partner disclosure provenance."""
    events = {row["tx_id"]: row for row in record.get("events", [])}
    claims = []
    for evidence_id in record.get("evidence", []):
        row = events.get(evidence_id)
        if not row:
            continue
        claims.append({
            "id": "OBS-" + evidence_id,
            "basis": "observed_record",
            "text": (
                f'{evidence_id}: {row["amount"]} {row["currency"]} from '
                f'{row["from_bank"]}/{row["from_account"]} to '
                f'{row["to_bank"]}/{row["to_account"]}; occurred '
                f'{row["event_time"]}, received {row["observed_at"]}, '
                f'linked {row["linked_at"]}.'
            ),
            "evidence_refs": [evidence_id],
        })
    if record.get("evidence"):
        claims.append({
            "id": "HYP-" + record["id"],
            "basis": "hypothesis",
            "text": (
                "The visible records show a pass-through pattern that may warrant "
                "human review. This is a triage hypothesis, not a finding of fraud."
            ),
            "evidence_refs": list(record["evidence"]),
        })

    grouped = {}
    for row in record.get("events", []):
        if row.get("source_bank") == home:
            continue
        disclosure_id = row.get("source_disclosure_id") or (
            "LEGACY-" + row["source_bank"] + "-" + row["observed_at"]
        )
        item = grouped.setdefault(disclosure_id, {
            "disclosure_id": disclosure_id,
            "source_bank": row["source_bank"],
            "received_at": row["observed_at"],
            "attestation_status": (
                "CALLER_DECLARED_UNVERIFIED"
                if row.get("source_disclosure_id")
                else "LEGACY_PROVENANCE_INCOMPLETE"
            ),
            "transaction_ids": [],
            "records": [],
        })
        item["transaction_ids"].append(row["tx_id"])
        item["records"].append({
            "transaction_id": row["tx_id"],
            "source_observed_at": row.get("source_observed_at"),
            "received_at": row["observed_at"],
            "linked_at": row["linked_at"],
        })
    return {
        **record,
        "claims": claims,
        "disclosures": list(grouped.values()),
    }


def append_case_revision(history, snapshot, recorded_at, reason):
    """Return a new revision only when the point-in-time case snapshot changed."""
    encoded = json.dumps(snapshot, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(encoded.encode("utf-8")).hexdigest()
    if history and history[-1].get("snapshot_hash") == digest:
        return None
    return {
        "revision": (history[-1]["revision"] + 1) if history else 1,
        "recorded_at": recorded_at,
        "reason": reason,
        "snapshot_hash": digest,
        "snapshot_json": encoded,
    }


def review_state(history):
    if not history:
        return {"revision": 0, "state": "Open", "assigned_to": None, "history": []}
    latest = max(history, key=lambda item: item["revision"])
    return {
        "revision": latest["revision"],
        "state": latest["state"],
        "assigned_to": latest.get("assigned_to"),
        "history": sorted(history, key=lambda item: item["revision"], reverse=True),
    }


def append_review_event(history, submission, case_record, recorded_at):
    """Validate and create one immutable review event using compare-and-swap revisioning."""
    if not isinstance(submission, dict):
        raise ValueError("Review payload must be an object")
    expected = submission.get("expected_revision")
    if type(expected) is not int or expected < 0:
        raise ValueError("expected_revision must be a non-negative integer")

    current = review_state(history)
    if expected != current["revision"]:
        raise RevisionConflict(
            f"Review revision conflict: expected {expected}, current {current['revision']}. "
            "Reload the latest case record before saving."
        )

    actor_value = submission.get("actor")
    if not isinstance(actor_value, str):
        raise ValueError("Actor must be a string")
    actor = actor_value.strip()
    if not actor or len(actor) > 120:
        raise ValueError("Actor is required and must be 120 characters or fewer")
    action = submission.get("action")
    if not isinstance(action, str) or action not in REVIEW_ACTIONS:
        raise ValueError("Unsupported review action")
    rationale_value = submission.get("rationale")
    if not isinstance(rationale_value, str):
        raise ValueError("Rationale must be a string")
    rationale = rationale_value.strip()
    if len(rationale) < 8 or len(rationale) > 4000:
        raise ValueError("Rationale must be between 8 and 4,000 characters")

    evidence_refs = submission.get("evidence_refs", [])
    if not isinstance(evidence_refs, list) or len(evidence_refs) > 50:
        raise ValueError("evidence_refs must be a list of at most 50 record IDs")
    if any(not isinstance(ref, str) or not ref.strip() for ref in evidence_refs):
        raise ValueError("Evidence references must be non-empty record IDs")
    if len(set(evidence_refs)) != len(evidence_refs):
        raise ValueError("Duplicate evidence references are not allowed")
    available = {row["tx_id"] for row in case_record.get("events", [])}
    unknown = sorted(set(evidence_refs) - available)
    if unknown:
        raise ValueError("Unknown evidence reference(s): " + ", ".join(unknown))

    hypothesis_value = submission.get("hypothesis", "")
    if not isinstance(hypothesis_value, str):
        raise ValueError("Hypothesis must be a string")
    hypothesis = hypothesis_value.strip()
    if len(hypothesis) > 2000:
        raise ValueError("Hypothesis must be 2,000 characters or fewer")
    if not evidence_refs and not hypothesis:
        raise ValueError("Cite at least one observed record or add a clearly marked hypothesis")

    assigned_to = current["assigned_to"]
    if action == "Assign":
        assigned_value = submission.get("assigned_to")
        if not isinstance(assigned_value, str):
            raise ValueError("Assignee must be a string")
        assigned_to = assigned_value.strip()
        if not assigned_to or len(assigned_to) > 120:
            raise ValueError("Assignee is required and must be 120 characters or fewer")
    elif action == "Unassign":
        assigned_to = None

    state = DISPOSITION_STATES.get(action, current["state"])
    return {
        "revision": current["revision"] + 1,
        "recorded_at": recorded_at,
        "actor": actor,
        "actor_status": "CALLER_DECLARED_UNVERIFIED",
        "action": action,
        "state": state,
        "assigned_to": assigned_to,
        "rationale": rationale,
        "evidence_refs": list(evidence_refs),
        "hypothesis": hypothesis or None,
    }


def attach_case_record(record, review_history, revision_history):
    state = review_state(review_history)
    public_revisions = [
        {
            "revision": item["revision"],
            "recorded_at": item["recorded_at"],
            "reason": item["reason"],
            "snapshot_hash": item["snapshot_hash"],
        }
        for item in revision_history
    ]
    return {
        **record,
        "review": state,
        "review_revision": state["revision"],
        "data_revision": public_revisions[-1]["revision"] if public_revisions else 0,
        "revision_history": public_revisions,
    }


def queue_case_record(case, review_history, revision_history):
    state = review_state(review_history)
    return {
        **case,
        "state": state["state"],
        "assigned_to": state["assigned_to"],
        "review_revision": state["revision"],
        "data_revision": revision_history[-1]["revision"] if revision_history else 0,
    }
