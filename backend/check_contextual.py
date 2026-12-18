"""Exercise a running Compose API, PostgreSQL and Celery/Redis worker."""
import json
import time
from urllib.request import Request,urlopen

base='http://127.0.0.1:8000'
def request(path,payload=None):
    data=json.dumps(payload).encode() if payload is not None else None
    with urlopen(Request(base+path,data=data,headers={'Content-Type':'application/json'}),timeout=30) as r:
        return json.load(r)

a=request('/api/contextual/evaluate',{'scenario':'cashback'})
assert a['assessment']['v3']['priority']==0
job=request('/api/contextual/jobs',{'scenario':'onward'})
for _ in range(40):
    status=request(job['status_url'])
    if status['status']=='completed':break
    if status['status']=='failed':raise AssertionError(status)
    time.sleep(2)
assert status['status']=='completed',status
assert status['result']['v3']['review']
health=request('/api/contextual/health')
assert health['cache']=='ok',health
print('PostgreSQL assessment persistence, durable job, Celery execution and Redis health passed.')
