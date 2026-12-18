import copy
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
from backend.app import app, transaction
from backend.services.contextual import build_profile, validate_config
from backend.services.contextual_demo import scenario
from backend.services.contextual_request import evaluate_request
from backend.services.ledger import parse
from backend.services.browser_dispatch import dispatch
from backend.jobs import run_pending


class ContextualTests(unittest.TestCase):
    def test_verified_context_only_explains_behavior(self):
        q = scenario(); a = evaluate_request(q)
        self.assertTrue(a['v1']['review']); self.assertTrue(a['v2']['review'])
        self.assertFalse(a['v3']['review']); self.assertEqual(a['v3']['context_relief'],30)
        q['contexts']=[]
        self.assertTrue(evaluate_request(q)['v3']['review'])
        a = evaluate_request(scenario('onward'))
        self.assertTrue(a['v3']['review']); self.assertEqual(a['v3']['priority'],100)

    def test_unverified_expired_irrelevant_context(self):
        for field,value in [('status','declared'),('account','someone-else'),('rail','NEFT'),('max_amount',1),('currency','USD'),('type','salary'),('confidence',0)]:
            q=scenario(); q['contexts'][0][field]=value
            self.assertEqual(evaluate_request(q)['v3']['context_relief'],0,field)
        q=scenario(); q['contexts'][0]['expires_at']='2026-11-01T12:01:00Z'
        self.assertEqual(evaluate_request(q)['v3']['context_relief'],0)

    def test_no_future_context_or_network(self):
        q=scenario('onward');q['as_of']='2026-11-01T12:04:00Z'
        a=evaluate_request(q)
        self.assertEqual(a['network']['cashout_refs'],[])
        self.assertEqual(a['v3']['priority'],0)
        q['contexts'][0]['observed_at']='2026-11-01T12:05:00Z'
        self.assertEqual(evaluate_request(q)['v3']['priority'],30)
        q=scenario('onward');q['as_of']='2026-11-01T12:09:00Z'
        self.assertTrue(evaluate_request(q)['v3']['review'])

    def test_delayed_network_and_future_history_excluded(self):
        q=scenario('onward')
        q['csv']=q['csv'].replace('2026-11-01T12:08:00+00:00,2026-11-01T12:08:00+00:00','2026-11-01T12:08:00+00:00,2026-11-02T12:08:00+00:00')
        a=evaluate_request(q)
        self.assertEqual(a['network']['cashout_refs'],[])
        base=scenario(); original=evaluate_request(base)
        base['csv']+='future,2026-11-03T12:00:00Z,2026-11-03T12:00:00Z,A,student-demo-0,A,late,99999,INR,UPI,mobile\n'
        self.assertEqual(evaluate_request(base),original)

    def test_profiles_and_cold_start(self):
        a=evaluate_request(scenario())
        self.assertEqual(a['sender_profile']['median'],100)
        self.assertEqual(a['sender_profile']['mad'],0)
        self.assertEqual(a['sender_profile']['outgoing_count'],29)
        self.assertNotIn('target',a['sender_profile']['evidence_refs'])
        a=evaluate_request(scenario('cold_start'))
        self.assertTrue(a['v3']['abstained']);self.assertEqual(a['v3']['suspicion'],0)
        self.assertEqual(a['v3']['sender_uncertainty'],1)

    def test_demographic_labels_have_no_effect(self):
        baseline=evaluate_request(scenario())
        for category in ['student','merchant','salaried','gig worker','household','unclassified']:
            q=scenario();q['category']=category
            self.assertEqual(evaluate_request(q),baseline)

    def test_context_version_time_travel(self):
        q=scenario();c=copy.deepcopy(q['contexts'][0]);c.update(version=2,status='rejected',observed_at='2026-11-01T12:09:00Z')
        q['contexts'].append(c)
        self.assertEqual(evaluate_request(q)['v3']['context_relief'],0)
        q['as_of']='2026-11-01T12:08:00Z'
        self.assertEqual(evaluate_request(q)['v3']['context_relief'],30)

    def test_scope_validation_and_permutation(self):
        q=scenario();a=evaluate_request(q)
        lines=q['csv'].splitlines();q['csv']='\n'.join([lines[0],*reversed(lines[1:])])+'\n'
        self.assertEqual(evaluate_request(q),a)
        q['source']='B'
        with self.assertRaises(ValueError):evaluate_request(q)
        for value in [float('nan'),-1,101]:
            from backend.services.contextual import CONFIG
            c={**CONFIG,'context_cap':value}
            with self.assertRaises(ValueError):validate_config(c)
        q=scenario();q['contexts'][0]['evidence_refs']=[]
        with self.assertRaises(ValueError):evaluate_request(q)

    def test_browser_dispatch_import_review_retry_partner(self):
        q={'op':'import','home':'A','source':'A','received':'','text':Path('public/examples/home.csv').read_text()}
        reply=dispatch(q);state=reply['workspace']
        self.assertGreater(len(state['cases']),0)
        case=next(c for c in state['cases'] if c['behavioral'])
        detail=dispatch({'op':'detail','home':'A','id':case['id'],'workspace':state})['value']
        self.assertEqual(detail['data_revision'],1)
        review={'actor':'Test analyst','action':'Escalate','rationale':'Review the visible evidence chain','evidence_refs':[case['seed']],'expected_revision':0}
        updated=dispatch({'op':'review','home':'A','id':case['id'],'workspace':state,'review':review})
        with self.assertRaises(ValueError):dispatch({'op':'review','home':'A','id':case['id'],'workspace':updated['workspace'],'review':review})
        retry=dispatch({**q,'workspace':updated['workspace']})
        self.assertEqual(retry['value']['accepted'],0)
        self.assertEqual(len(retry['workspace']['audit']),1)
        self.assertEqual(len(retry['workspace']['reviews'][case['id']]),1)
        partner=dispatch({**q,'source':'B','received':'2025-05-08T17:44:00Z','text':Path('public/examples/partner.csv').read_text(),'workspace':retry['workspace']})
        self.assertGreater(len(partner['workspace']['revisions'][case['id']]),1)
        self.assertEqual(len(partner['workspace']['reviews'][case['id']]),1)


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.env=patch.dict(os.environ,{'SCRN_SQLITE':self.temp.name+'/test.sqlite3'})
        self.env.start();self.client=TestClient(app)
    def tearDown(self):
        self.env.stop();self.temp.cleanup()
    def test_api_import_review_and_retry(self):
        r=self.client.post('/api/ingest/csv?home=A&source=A',content=Path('public/examples/home.csv').read_text(),headers={'Content-Type':'text/csv'})
        self.assertEqual(r.status_code,200,r.text)
        queue=self.client.get('/api/discovery?home=A').json()
        case=next(c for c in queue['cases'] if c['behavioral'])
        url='/api/discovery/'+case['id']
        detail=self.client.get(url+'?home=A').json()
        self.assertEqual(detail['data_revision'],1)
        review={'actor':'API analyst','action':'Escalate','rationale':'Investigate the linked visible records','evidence_refs':[case['seed']],'expected_revision':0}
        self.assertEqual(self.client.post(url+'/review?home=A',json=review).status_code,200)
        self.assertEqual(self.client.post(url+'/review?home=A',json=review).status_code,409)
        r=self.client.post('/api/ingest/csv?home=A&source=A',content=Path('public/examples/home.csv').read_text(),headers={'Content-Type':'text/csv'})
        self.assertTrue(r.json()['replayed'])
        self.assertEqual(self.client.get(url+'?home=A').json()['review_revision'],1)
    def test_context_and_assessment_append_only(self):
        c=scenario()['contexts'][0]
        for _ in range(2):self.assertEqual(self.client.post('/api/contextual/contexts?home=A',json=c).status_code,200)
        self.assertEqual(len(self.client.get('/api/contextual/contexts?home=A').json()),1)
        self.assertEqual(self.client.post('/api/contextual/contexts?home=A',json={**c,'status':'rejected'}).status_code,409)
        r=self.client.post('/api/contextual/evaluate',json={'scenario':'cashback'})
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(r.json()['assessment']['v3']['priority'],0)
        with transaction() as (db,p):
            with self.assertRaises(Exception):db.execute('DELETE FROM contextual_assessments')
    def test_jobs_idempotency_and_health(self):
        r=self.client.post('/api/contextual/jobs',json={'scenario':'onward'})
        self.assertEqual(r.status_code,202,r.text)
        self.assertEqual(r.json(),self.client.post('/api/contextual/jobs',json={'scenario':'onward'}).json())
        self.assertEqual(run_pending(transaction),1)
        self.assertEqual(run_pending(transaction),0)
        result=self.client.get(r.json()['status_url']).json()
        self.assertEqual(result['status'],'completed');self.assertTrue(result['result']['v3']['review'])
        self.assertEqual(self.client.get('/api/contextual/health').status_code,200)
    def test_api_bad_inputs(self):
        for q in [{},{'scenario':'bogus'},{'payload':{'csv':12}},{'payload':{'csv':'bad'}}]:
            self.assertEqual(self.client.post('/api/contextual/evaluate',json=q).status_code,422)

if __name__=='__main__':unittest.main()
