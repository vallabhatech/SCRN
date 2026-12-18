"""Shared bounded request adapter; preserves source disclosure boundaries."""
from .discovery import collect
from .contextual import assess


def evaluate_request(q):
    if not isinstance(q, dict) or not isinstance(q.get("csv"), str):
        raise ValueError("Provide a ledger CSV")
    if len(q["csv"].encode()) > 2_000_000:
        raise ValueError("V3 shadow requests are limited to 2 MB")
    home = q.get("home", "").strip()
    source = q.get("source", home).strip()
    rows, _ = collect([], q["csv"], home, source, q.get("received", ""))
    if len(rows) > 2000:
        raise ValueError("V3 interactive limit: 2,000 transactions")
    contexts = q.get("contexts", [])
    if not isinstance(contexts, list) or len(contexts) > 100:
        raise ValueError("Provide at most 100 context versions")
    return assess(rows, q.get("target_id"), home, q.get("as_of", ""), contexts, q.get("config"))
