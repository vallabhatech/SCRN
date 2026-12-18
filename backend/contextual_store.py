"""Additive V3 tables, separate from the existing ledger migration namespace."""
import hashlib
import json
from datetime import datetime, timezone


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def schema(db, p):
    db.execute("CREATE TABLE IF NOT EXISTS contextual_schema(version INTEGER PRIMARY KEY)")
    for sql in (
        "CREATE TABLE IF NOT EXISTS context_versions(home TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(home,id,version))",
        "CREATE TABLE IF NOT EXISTS contextual_assessments(home TEXT NOT NULL,id TEXT NOT NULL,recorded_at TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(home,id))",
        "CREATE TABLE IF NOT EXISTS behavioral_profile_versions(home TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(home,id))",
        "CREATE TABLE IF NOT EXISTS detection_configs(id TEXT PRIMARY KEY,payload TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS processing_jobs(id TEXT PRIMARY KEY,payload TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,result TEXT,error TEXT,updated_at TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS processing_jobs_status ON processing_jobs(status,updated_at)",
    ):
        db.execute(sql)
    for table in ('context_versions','contextual_assessments','behavioral_profile_versions','detection_configs'):
        if p == '?':
            for action in ('UPDATE','DELETE'):
                db.execute(f"CREATE TRIGGER IF NOT EXISTS immutable_{table}_{action} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'V3 evidence is append-only'); END")
        else:
            db.execute("CREATE OR REPLACE FUNCTION reject_contextual_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'V3 evidence is append-only'; END; $$")
            trigger = 'immutable_' + table
            if not db.execute("SELECT 1 FROM pg_trigger WHERE tgrelid=%s::regclass AND tgname=%s", (table,trigger)).fetchone():
                db.execute(f"CREATE TRIGGER {trigger} BEFORE UPDATE OR DELETE ON {table} FOR EACH ROW EXECUTE FUNCTION reject_contextual_change()")
    db.execute("INSERT INTO contextual_schema(version) VALUES (1) ON CONFLICT DO NOTHING")


def save_assessment(db, p, payload, assessment):
    schema(db,p)
    home = payload['home']
    identity = digest({'input':payload,'configuration':assessment['configuration']})
    now = datetime.now(timezone.utc).isoformat()
    db.execute(f"INSERT INTO contextual_assessments VALUES ({p},{p},{p},{p}) ON CONFLICT DO NOTHING", (home,identity,now,json.dumps(assessment)))
    for profile in (assessment['sender_profile'],assessment['recipient_profile']):
        db.execute(f"INSERT INTO behavioral_profile_versions VALUES ({p},{p},{p}) ON CONFLICT DO NOTHING", (home,digest(profile),json.dumps(profile)))
    config = assessment['configuration']
    db.execute(f"INSERT INTO detection_configs VALUES ({p},{p}) ON CONFLICT DO NOTHING", (digest(config),json.dumps(config)))
    return identity
