"""Optional Celery executor. Database is authoritative; Redis is disposable."""
import json
import os
from datetime import datetime, timedelta, timezone
from .contextual_store import schema, save_assessment, digest
from .services.contextual_request import evaluate_request


def redis_client():
    if not os.getenv('REDIS_URL'):
        return None
    import redis
    return redis.Redis.from_url(os.environ['REDIS_URL'],socket_connect_timeout=1,socket_timeout=1,decode_responses=True)


def redis_health():
    try:
        client = redis_client()
        if client is None:
            return {'cache':'disabled','worker':'not configured'}
        client.ping()
        return {'cache':'ok','worker':'recent heartbeat' if client.get('scrn:v3:worker:heartbeat') else 'no recent heartbeat'}
    except Exception:
        return {'cache':'unavailable','worker':'unknown'}


def run_pending(transaction):
    now = datetime.now(timezone.utc)
    # Serialized claims use the existing transaction lock. Stale claims recover.
    with transaction() as (db,p):
        schema(db,p)
        stale = (now-timedelta(minutes=5)).isoformat()
        db.execute(f"UPDATE processing_jobs SET status='pending' WHERE status='running' AND updated_at<{p}",(stale,))
        rows = db.execute(f"SELECT id,payload,attempts FROM processing_jobs WHERE status='pending' AND updated_at<={p} ORDER BY updated_at LIMIT 10",(now.isoformat(),)).fetchall()
        for identity,_,_ in rows:
            db.execute(f"UPDATE processing_jobs SET status='running',attempts=attempts+1,updated_at={p} WHERE id={p}",(now.isoformat(),identity))
    for identity,raw,attempts in rows:
        try:
            payload = json.loads(raw)
            # Content-addressed cache includes workspace, input and scoring version.
            from .services.contextual import CONFIG
            key = 'scrn:v3:' + digest(payload['home'])[:16] + ':assessment:' + digest([payload,CONFIG])
            client, a = None, None
            try:
                client = redis_client()
                cached = client.get(key) if client else None
                if cached:
                    a = json.loads(cached)
            except Exception:
                pass
            a = a or evaluate_request(payload)
            try:
                if client:
                    client.setex(key,300,json.dumps(a))
            except Exception:
                pass  # Fail open to deterministic computation and persistent evidence.
            with transaction() as (db,p):
                save_assessment(db,p,payload,a)
                db.execute(f"UPDATE processing_jobs SET status='completed',result={p},error=NULL,updated_at={p} WHERE id={p}", (json.dumps(a),datetime.now(timezone.utc).isoformat(),identity))
        except Exception:
            with transaction() as (db,p):
                status = 'failed' if attempts+1 >= 3 else 'pending'
                retry_at = datetime.now(timezone.utc)+timedelta(seconds=2**(attempts+1)*5)
                db.execute(f'UPDATE processing_jobs SET status={p},error={p},updated_at={p} WHERE id={p}',(status,'Evaluation failed; inspect authorized local diagnostics',retry_at.isoformat(),identity))
    try:
        client = redis_client()
        if client:
            client.setex('scrn:v3:worker:heartbeat',60,datetime.now(timezone.utc).isoformat())
    except Exception:
        pass
    return len(rows)
