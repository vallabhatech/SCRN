"""Reproducible authored-scenario regression evaluation, not external validation."""
import argparse
import hashlib
import json
import platform
import time
from pathlib import Path
from backend.services.contextual_demo import scenario
from backend.services.contextual_request import evaluate_request


def metrics(rows, field):
    tp=fp=tn=fn=0
    for r in rows:
        pred=r[field]['review']; label=r['label']
        tp+=int(pred and label);fp+=int(pred and not label)
        tn+=int(not pred and not label);fn+=int(not pred and label)
    precision=tp/(tp+fp) if tp+fp else 0
    recall=tp/(tp+fn) if tp+fn else 0
    return {'tp':tp,'fp':fp,'tn':tn,'fn':fn,'precision':precision,'recall':recall,
            'f1':2*precision*recall/(precision+recall) if precision+recall else 0,
            'false_positive_rate':fp/(fp+tn) if fp+tn else 0,'false_negative_rate':fn/(tp+fn) if tp+fn else 0}


def run():
    rows=[];elapsed=[];inputs=[]
    for variant in range(12):
        for kind in ('cashback','onward','unverified','cold_start','salary','merchant_settlement','concealed'):
            q=scenario(kind,variant);inputs.append(q)
            start=time.perf_counter();a=evaluate_request(q);elapsed.append((time.perf_counter()-start)*1000)
            without=evaluate_request({**q,'contexts':[]})
            rows.append({'kind':kind,'variant':variant,'label':kind in {'onward','unverified','concealed'},
                         'v1':a['v1'],'v2':a['v2'],'v3':a['v3'],'v3_without_context':without['v3']})
    timings=sorted(elapsed)
    budget={}
    for strategy in ('v1','v2','v3'):
        ranked=sorted(rows,key=lambda r:-(r[strategy].get('priority',r[strategy].get('score',0))))
        budget[strategy]={str(k):sum(r['label'] for r in ranked[:k])/min(k,len(ranked)) for k in (10,20,50)}
    return {'dataset':'84 authored synthetic variants; 12 variants of 7 templates',
            'limitations':['Templates co-developed with scoring logic; NOT a held-out benchmark',
                           'Known failures: benign settlement can alert; concealed fraud without visible evidence can be missed',
                           'No public-dataset V3 efficacy or calibration claim',
                           'Cold-start abstention counts as a non-alert for these confusion matrices',
                           'Weights are provisional; no learned threshold optimization',
                           'Local per-request timings exclude browser startup, network and database'],
            'input_sha256':hashlib.sha256(json.dumps(inputs,sort_keys=True).encode()).hexdigest(),
            'configuration':'v3-shadow-1','rows':rows,
            'metrics':{s:metrics(rows,s) for s in ('v1','v2','v3','v3_without_context')},
            'review_budget_positive_yield':budget,
            'abstention_rate':sum(r['v3']['abstained'] for r in rows)/len(rows),
            'runtime':{'python':platform.python_version(),'platform':platform.platform(),'processor':platform.processor()},
            'latency_ms':{'p50':timings[len(timings)//2],'p95':timings[int((len(timings)-1)*.95)],'p99':timings[int((len(timings)-1)*.99)]}}

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--output',default='experiments/results/contextual.json');args=parser.parse_args()
    result=run();Path(args.output).parent.mkdir(parents=True,exist_ok=True);Path(args.output).write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k not in ('rows','limitations')},indent=2))
