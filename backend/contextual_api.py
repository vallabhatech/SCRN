"""Local-only synthetic shadow APIs. Public Vercel uses in-browser Python."""
from datetime import datetime, timezone
import json
from fastapi import APIRouter, Body, HTTPException
from .services.contextual import validate_context
from .services.contextual_demo import scenario
from .services.contextual_request import evaluate_request
from .contextual_store import schema, digest, save_assessment


def resolve(q):
    payload = scenario(q['scenario']) if q.get('scenario') else q.get('payload')
    if not isinstance(payload, dict):
        raise ValueError('Provide a scenario or payload')
    return dict(payload, contexts=[]) if q.get('without_context') else payload


def create_routes(transaction):
    router = APIRouter()

    @router.post('/api/contextual/evaluate')
    def evaluate(q: dict = Body(...)):
        try:
            payload = resolve(q)
            a = evaluate_request(payload)
            with transaction() as (db,p):
                identity = save_assessment(db,p,payload,a)
            return {'assessment':a,'input':payload,'assessment_id':identity}
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.get('/api/contextual/contexts')
    def contexts(home: str):
        with transaction() as (db,p):
            schema(db,p)
            return [json.loads(r[0]) for r in db.execute(f'SELECT payload FROM context_versions WHERE home={p} ORDER BY id,version',(home,))]

    @router.post('/api/contextual/contexts')
    def append_context(home: str, record: dict = Body(...)):
        try:
            c = validate_context(record)
            if c['bank'] != home:
                raise ValueError('Context must belong to this home workspace')
            with transaction() as (db,p):
                schema(db,p)
                previous = db.execute(f'SELECT version,payload FROM context_versions WHERE home={p} AND id={p} ORDER BY version DESC LIMIT 1',(home,c['id'])).fetchone()
                if previous and previous[0] == c['version'] and json.loads(previous[1]) == c:
                    return c
                if c['version'] != (previous[0]+1 if previous else 1):
                    raise HTTPException(409,'Append the next context version; history cannot be overwritten')
                if previous and c['observed_at'] < json.loads(previous[1])['observed_at']:
                    raise ValueError('New context version cannot predate the previous observation')
                db.execute(f'INSERT INTO context_versions VALUES ({p},{p},{p},{p})',(home,c['id'],c['version'],json.dumps(c)))
            return c
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            raise HTTPException(422,str(exc)) from exc

    @router.post('/api/contextual/jobs', status_code=202)
    def submit(q: dict = Body(...)):
        # Durable PostgreSQL/SQLite job first; the periodic worker picks it up.
        try:
            payload = resolve(q)
            evaluate_request(payload)  # bounded validation; synchronous endpoint is best for small jobs
            identity = digest(payload)
            with transaction() as (db,p):
                schema(db,p)
                db.execute(f'INSERT INTO processing_jobs(id,payload,status,updated_at) VALUES ({p},{p},{p},{p}) ON CONFLICT DO NOTHING',
                           (identity,json.dumps(payload),'pending',datetime.now(timezone.utc).isoformat()))
            return {'id':identity, 'status_url':'/api/contextual/jobs/'+identity}
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            raise HTTPException(422,str(exc)) from exc

    @router.get('/api/contextual/jobs/{identity}')
    def job(identity: str):
        with transaction() as (db,p):
            schema(db,p)
            row = db.execute(f'SELECT status,attempts,result,error FROM processing_jobs WHERE id={p}',(identity,)).fetchone()
            if not row:
                raise HTTPException(404,'Unknown job')
            return {'id':identity,'status':row[0],'attempts':row[1],'result':json.loads(row[2]) if row[2] else None,'error':row[3]}

    @router.get('/api/contextual/health')
    def health():
        with transaction() as (db,p):
            schema(db,p)
            counts = dict(db.execute('SELECT status,COUNT(*) FROM processing_jobs GROUP BY status'))
        from .jobs import redis_health
        return {'database':'ok','jobs':counts,**redis_health(), 'mode':'local synthetic shadow; no banking actions'}

    @router.get('/metrics')
    def metrics():
        from fastapi.responses import PlainTextResponse
        state = health()
        body = '# TYPE scrn_jobs gauge\n'
        for status in ('pending','running','completed','failed'):
            body += f'scrn_jobs{{status="{status}"}} {state["jobs"].get(status,0)}\n'
        body += f'scrn_cache_available {int(state["cache"] == "ok")}\n'
        return PlainTextResponse(body,media_type='text/plain; version=0.0.4')
    return router
