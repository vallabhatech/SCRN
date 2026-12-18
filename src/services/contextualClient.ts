import { persistent } from './ledgerClient';
export interface ContextInput { csv: string; home: string; source: string; received: string; target_id: string; as_of: string; contexts: unknown[] }
export interface Profile { account: string[]; median: number | null; mad: number | null; p90: number | null; history_count: number; outgoing_count: number; history_days: number; confidence: number; regular_hours_utc: number[]; evidence_refs: string[]; profile_version: string; drift: string; windows: Record<string, { incoming_count: number; outgoing_count: number; distinct_senders: number; distinct_recipients: number }> }
export interface Assessment {
  transaction_id: string; as_of: string; mode: string; configuration: {version: string};
  v1: {score: number; review: boolean}; v2: {score: number; review: boolean};
  v3: {suspicion: number; priority: number; review: boolean; uncertainty: number; sender_uncertainty: number; recipient_uncertainty: number; evidence_strength: string; urgency: string; abstained: boolean; context_relief: number};
  sender_profile: Profile; recipient_profile: Profile;
  components: {code: string; points: number; evidence_refs: string[]; kind: string}[];
  contexts_matched: {id: string; version: number; status: string; source: string; evidence_refs: string[]; expires_at: string}[];
  contexts_ignored: {id: string; status: string}[];
  counterfactual: {priority_without_context: number; priority_with_context: number};
  network: {onward_refs: string[]; cashout_refs: string[]; scope: string}; evidence_gaps: string[]; limitations: string[]; recommendation: string;
}
export interface ContextResult {assessment: Assessment; input: ContextInput}
export async function contextualRequest(request: {scenario?: string; payload?: ContextInput; without_context?: boolean}): Promise<ContextResult> {
  if (persistent) {
    const response = await fetch('/api/contextual/evaluate', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(request)});
    const value = await response.json();
    if (!response.ok) throw new Error(value.detail || 'Context evaluation failed');
    return value;
  }
  const worker = new Worker(new URL('./ledgerWorker.ts', import.meta.url), {type:'module'});
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {worker.terminate(); reject(new Error('Python runtime timed out. Retry the evaluation.'));}, 90000);
    const finish = () => {clearTimeout(timeout); worker.terminate();};
    worker.onmessage = ({data}) => {finish(); data.error ? reject(new Error(data.error)) : resolve(data.value);};
    worker.onerror = (event) => {finish(); reject(new Error(event.message));};
    worker.postMessage({op:'contextual', ...request});
  });
}
