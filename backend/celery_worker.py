import os
from celery import Celery
from .jobs import run_pending

celery = Celery('scrn', broker=os.environ['REDIS_URL'])
celery.conf.update(task_serializer='json',accept_content=['json'],result_serializer='json',
                   task_acks_late=True,worker_prefetch_multiplier=1,
                   broker_connection_retry_on_startup=True,
                   beat_schedule={'recover-and-run':{'task':'scrn.run_pending','schedule':10.0}})

@celery.task(name='scrn.run_pending',ignore_result=True)
def process():
    from .app import transaction
    return run_pending(transaction)
