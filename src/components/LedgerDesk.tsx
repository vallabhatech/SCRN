import { useEffect, useState, type FormEvent } from "react";
import { ledgerRequest, persistent } from "../services/ledgerClient";

interface Profile {
  history_days: number;
  fan_in_z: number | null;
  burst_senders: number;
  rolling_30d_inflow_count: number;
  unique_counterparties_7d: number;
  typical_settlement_cadence: number | null;
}
export interface Candidate {
  id: string;
  seed: string;
  account: string[];
  fixed: boolean;
  behavioral: boolean;
  ratio: number;
  observed_at: string;
  profile: Profile;
  evidence: string[];
  active?: boolean;
  state?: string;
  assigned_to?: string | null;
  review_revision?: number;
  data_revision?: number;
}
interface LedgerRow {
  tx_id: string;
  event_time: string;
  observed_at: string;
  linked_at: string;
  from_bank: string;
  from_account: string;
  to_bank: string;
  to_account: string;
  amount: string;
  currency: string;
  source_bank: string;
  source_observed_at?: string;
  source_disclosure_id?: string;
}
interface Claim {
  id: string;
  basis: "observed_record" | "hypothesis";
  text: string;
  evidence_refs: string[];
}
interface Disclosure {
  disclosure_id: string;
  source_bank: string;
  received_at: string;
  attestation_status: string;
  transaction_ids: string[];
  records: { transaction_id: string; source_observed_at?: string; received_at: string; linked_at: string }[];
}
type ReviewAction =
  | "Confirm"
  | "Dismiss"
  | "Escalate"
  | "Need more information"
  | "Assign"
  | "Unassign";
interface ReviewEvent {
  revision: number;
  recorded_at: string;
  actor: string;
  actor_status: string;
  action: ReviewAction;
  state: string;
  assigned_to: string | null;
  rationale: string;
  evidence_refs: string[];
  hypothesis: string | null;
}
interface Detail extends Candidate {
  events: LedgerRow[];
  attribution_source: string;
  attribution: {
    min_tainted_share: number;
    max_tainted_share: number;
    fifo_share: number;
    pro_rata_share: number;
    assumed_opening: string;
  };
  cashouts: {
    id: string;
    event_time: string;
    observed_at: string;
    lead_seconds: number;
  }[];
  claims: Claim[];
  disclosures: Disclosure[];
  review: { revision: number; state: string; assigned_to: string | null; history: ReviewEvent[] };
  review_revision: number;
  data_revision: number;
  revision_history: { revision: number; recorded_at: string; reason: string; snapshot_hash: string }[];
}
interface Receipt {
  accepted: number;
  duplicates: number;
  out_of_scope: number;
  source_bank: string;
  partner_received_at: string | null;
}
interface Queue {
  cases: Candidate[];
  audit: Receipt[];
}
const btn =
  "border border-slate-300 bg-white rounded px-3 py-2 hover:border-slate-600 disabled:opacity-50";
const pct = (n: number) => (n * 100).toFixed(1) + "%";
const clock = (s: string) => s.replace("T", " ").replace(".000000+00:00", "Z");
const pctSpan = (lo: number, hi: number) => pct(lo) + " to " + pct(hi);

function InvestigatorCaseRecord({
  record,
  home,
  onRecordChanged,
  visibleEventIds,
}: {
  record: Detail;
  home: string;
  onRecordChanged: (updated: Detail) => void;
  visibleEventIds: Set<string>;
}) {
  const [actor, setActor] = useState("Demo Analyst");
  const [action, setAction] = useState<ReviewEvent["action"]>("Escalate");
  const [assignedTo, setAssignedTo] = useState(record.review.assigned_to ?? "");
  const [rationale, setRationale] = useState("");
  const [evidenceRefs, setEvidenceRefs] = useState<string[]>(
    record.evidence.slice(0, 1),
  );
  const [hypothesis, setHypothesis] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const visibleDisclosures = record.disclosures.filter((disclosure) =>
    disclosure.transaction_ids.every((id) => visibleEventIds.has(id)),
  );

  useEffect(() => {
    setAssignedTo(record.review.assigned_to ?? "");
  }, [record.review.assigned_to]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const updated = await ledgerRequest<Detail>({
        op: "review",
        home,
        id: record.id,
        review: {
          expected_revision: record.review.revision,
          actor,
          action,
          assigned_to: assignedTo,
          rationale,
          evidence_refs: evidenceRefs,
          hypothesis,
        },
      });
      onRecordChanged(updated);
      setRationale("");
      setHypothesis("");
      setMessage("Review event saved as revision " + updated.review.revision + ".");
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      const status = (cause as Error & { status?: number }).status;
      if (status === 409 || reason.includes("Review revision conflict")) {
        try {
          const latest = await ledgerRequest<Detail>({
            op: "detail",
            home,
            id: record.id,
          });
          onRecordChanged(latest);
          setError("Another analyst saved a newer decision. The latest revision has been reloaded; review it before submitting again.");
        } catch {
          setError("A concurrent change was detected, but the latest case could not be reloaded. Refresh the case before retrying.");
        }
      } else {
        setError(reason);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 border border-slate-300 bg-white p-4 rounded">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Investigator case record</h2>
          <p className="text-sm text-slate-600">
            {record.review.state} · Revision {record.review.revision} · Data revision {record.data_revision}
          </p>
          <p className="text-sm text-slate-600">
            Assigned to {record.review.assigned_to || "Unassigned"}
          </p>
        </div>
        <span className="text-xs border rounded px-2 py-1">Append-only activity</span>
      </div>

      <div className="space-y-2">
        <h3 className="font-semibold">Case summary claims</h3>
        {record.claims.map((claim) => (
          <article key={claim.id} className="border-l-4 border-slate-300 bg-slate-50 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{claim.basis === "observed_record" ? "Observed record" : "Hypothesis"}</strong>
              <span className="font-mono text-xs text-slate-500">{claim.id}</span>
            </div>
            <p className="mt-1">{claim.text}</p>
            <p className="mt-1 text-xs text-slate-600">
              Evidence references: {claim.evidence_refs.join(", ")}
            </p>
          </article>
        ))}
      </div>

      <div className="space-y-2">
        <h3 className="font-semibold">Partner disclosure provenance</h3>
        {visibleDisclosures.map((disclosure) => (
          <article key={disclosure.disclosure_id} className="border rounded p-3 text-sm">
            <div className="font-semibold">
              {disclosure.source_bank} · {disclosure.disclosure_id}
            </div>
            <p className="text-xs text-amber-800">
              {disclosure.attestation_status.replaceAll("_", " ")}
            </p>
            <p className="text-xs text-slate-600">Partner response received {clock(disclosure.received_at)}</p>
            {disclosure.records.map((entry) => (
              <p key={entry.transaction_id} className="mt-2 text-xs text-slate-700">
                {entry.transaction_id} · source observed {entry.source_observed_at ? clock(entry.source_observed_at) : "not supplied"} · received {clock(entry.received_at)} · path linked {clock(entry.linked_at)}
              </p>
            ))}
          </article>
        ))}
        {record.disclosures.length === 0 ? (
          <p className="text-sm text-slate-600">No partner disclosure is visible in this case.</p>
        ) : visibleDisclosures.length < record.disclosures.length ? (
          <p className="text-xs text-slate-500">Additional partner provenance will appear when its evidence path becomes available in the replay.</p>
        ) : null}
        <p className="text-xs text-slate-500">
          Source and actor labels are caller-declared, not identity-verified. Source verification and authenticated analyst identity remain part of prerequisite issue #4.
        </p>
      </div>

      <form className="space-y-3 border-t pt-4" onSubmit={save}>
        <h3 className="font-semibold">Record a disposition or assignment</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-sm">
            Actor label
            <input className={btn + " w-full mt-1"} value={actor} maxLength={120} onChange={(event) => setActor(event.target.value)} required />
          </label>
          <label className="block text-sm">
            Review action
            <select className={btn + " w-full mt-1"} value={action} onChange={(event) => setAction(event.target.value as ReviewEvent["action"])}>
              <option value="Escalate">Escalate</option>
              <option value="Confirm">Confirm</option>
              <option value="Dismiss">Dismiss</option>
              <option value="Need more information">Need more information</option>
              <option value="Assign">Assign</option>
              <option value="Unassign">Unassign</option>
            </select>
          </label>
        </div>
        {action === "Assign" && (
          <label className="block text-sm">
            Assigned analyst
            <input className={btn + " w-full mt-1"} value={assignedTo} maxLength={120} onChange={(event) => setAssignedTo(event.target.value)} required />
          </label>
        )}
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Observed evidence references</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {record.evidence.map((id) => (
              <label key={id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={evidenceRefs.includes(id)}
                  onChange={(event) => setEvidenceRefs((current) =>
                    event.target.checked ? [...current, id] : current.filter((value) => value !== id)
                  )}
                />
                <span className="font-mono">{id}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm">
          Analyst rationale
          <textarea className="w-full border rounded p-2 mt-1" rows={3} value={rationale} onChange={(event) => setRationale(event.target.value)} minLength={8} maxLength={4000} required placeholder="Explain the review decision and cite the selected records." />
        </label>
        <label className="block text-sm">
          Hypothesis (optional; explicitly labelled as a hypothesis)
          <textarea className="w-full border rounded p-2 mt-1" rows={2} value={hypothesis} onChange={(event) => setHypothesis(event.target.value)} maxLength={2000} placeholder="State what remains uncertain; do not present it as an observed fact." />
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
        <button className={btn} disabled={saving || !actor.trim() || rationale.trim().length < 8 || (!evidenceRefs.length && !hypothesis.trim()) || (action === "Assign" && !assignedTo.trim())}>
          {saving ? "Saving review event…" : "Append review event"}
        </button>
        <p className="text-xs text-slate-500">
          Save uses revision {record.review.revision}. A stale revision is rejected with a conflict; earlier decisions remain in the activity history.
        </p>
      </form>

      <div className="space-y-2 border-t pt-4">
        <h3 className="font-semibold">Activity record ({record.review.history.length})</h3>
        {record.review.history.length === 0 ? (
          <p className="text-sm text-slate-600">No analyst activity has been recorded for this case.</p>
        ) : (
          record.review.history.map((event) => (
            <article key={event.revision} className="border rounded p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>#{event.revision} · {event.action} · {event.state}</strong>
                <span className="font-mono text-xs text-slate-500">{clock(event.recorded_at)}</span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                {event.actor} · actor {event.actor_status.replaceAll("_", " ").toLowerCase()} · assigned to {event.assigned_to || "Unassigned"}
              </p>
              <p className="mt-2">{event.rationale}</p>
              <p className="text-xs text-slate-600 mt-1">Evidence: {event.evidence_refs.join(", ") || "None"}</p>
              {event.hypothesis && <p className="text-xs mt-1"><strong>Hypothesis:</strong> {event.hypothesis}</p>}
            </article>
          ))
        )}
      </div>

      <div className="space-y-2 border-t pt-4">
        <h3 className="font-semibold">Case data revisions ({record.revision_history.length})</h3>
        {record.revision_history.map((revision) => (
          <p key={revision.revision} className="text-xs text-slate-600">
            #{revision.revision} · {revision.reason.replaceAll("_", " ")} · {clock(revision.recorded_at)} · snapshot {revision.snapshot_hash.slice(0, 12)}
          </p>
        ))}
      </div>
    </section>
  );
}

function DeskReplay({
  record,
  home,
  onRecordChanged,
}: {
  record: Detail;
  home: string;
  onRecordChanged: (updated: Detail) => void;
}) {
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<"fixed" | "behavioral">("behavioral");
  const rows = record.events.slice(0, step);
  const seen = new Set(rows.map((r) => r.tx_id));
  const triggered = record.evidence.every((id) => seen.has(id));
  const external = new Set(
    rows.flatMap((r) => [r.from_bank, r.to_bank]).filter((b) => b !== home),
  );
  const a = record.attribution;
  return (
    <section className="space-y-3 border-l-4 border-teal-700 bg-white p-5">
      <h2 className="text-xl font-semibold">Case detail · Event replay</h2>
      <p>
        {record.account[1]} · {record.id} · UTC
      </p>
      <InvestigatorCaseRecord
        record={record}
        home={home}
        onRecordChanged={onRecordChanged}
        visibleEventIds={seen}
      />
      <label>
        Review policy{" "}
        <select
          value={mode}
          className={btn}
          onChange={(e) => setMode(e.target.value as typeof mode)}
        >
          <option value="fixed">V1 · 65% pass-through</option>
          <option value="behavioral">
            V2 · pass-through and unusual fan-in
          </option>
        </select>
      </label>
      <div className="flex gap-2 flex-wrap items-center">
        <button
          className={btn}
          disabled={!step}
          onClick={() => setStep(step - 1)}
        >
          Previous
        </button>
        <button
          className={btn}
          disabled={step === record.events.length}
          onClick={() => setStep(step + 1)}
        >
          Next
        </button>
        <button className={btn} disabled={!step} onClick={() => setStep(0)}>
          Restart
        </button>
        <span>{step} records linked</span>
      </div>
      <div aria-live="polite">
        <strong>
          {triggered && record[mode]
            ? "Open for human review"
            : "Below review threshold"}
        </strong>
        {triggered && (
          <>
            <p>
              At {clock(record.observed_at)}, {record.seed} brought onward
              payments to {pct(record.ratio)} of visible receipts in 30 minutes.{" "}
              {record.profile.burst_senders} recent senders.{" "}
              {record.profile.fan_in_z === null
                ? "Insufficient baseline history."
                : "Fan-in deviation " +
                  record.profile.fan_in_z.toFixed(2) +
                  " standard deviations (threshold above 3)."}
            </p>
            <p>Evidence · {record.evidence.join(", ")}</p>
            <p>
              Prior history · {record.profile.history_days} complete reference
              days, {record.profile.rolling_30d_inflow_count} inbound records,{" "}
              {record.profile.unique_counterparties_7d} counterparties in 7
              days.
            </p>
          </>
        )}
      </div>
      {Array.from(external).map((bank) => (
        <p key={bank}>
          <b>{bank}</b> ·{" "}
          {rows.some((r) => r.source_bank === bank)
            ? "PARTNER_RESPONSE_RECEIVED · Only disclosed records visible"
            : "EXTERNAL_UNOBSERVED · Awaiting partner records"}
        </p>
      ))}
      {triggered && a && (
        <div className="border p-3">
          <h3 className="font-semibold">Funds mixing uncertainty</h3>
          <p>
            Possible share of this debit from {record.attribution_source} ·{" "}
            {pctSpan(a.min_tainted_share, a.max_tainted_share)}
          </p>
          <meter
            aria-label="Maximum attributable share"
            min={0}
            max={1}
            value={a.max_tainted_share}
          />
          <p>
            FIFO {pct(a.fifo_share)} · Pro rata {pct(a.pro_rata_share)}. Both
            estimates assume an opening balance of {a.assumed_opening}{" "}
            {record.account[2]} over the visible history. The actual opening
            balance is unknown.
          </p>
        </div>
      )}
      <ol className="divide-y">
        {rows.map((r) => (
          <li className="py-2 break-all" key={r.tx_id}>
            <strong>{r.tx_id}</strong> · {r.amount} {r.currency} · {r.from_bank}
            /{r.from_account} → {r.to_bank}/{r.to_account}
            <p>
              Occurred {clock(r.event_time)} · Received {clock(r.observed_at)}
              {r.linked_at !== r.observed_at &&
                " · Linked " + clock(r.linked_at)}
            </p>
          </li>
        ))}
      </ol>
      {step === record.events.length && (
        <div>
          <b>Completed replay</b>
          {record.cashouts.length ? (
            record.cashouts.map((c) => (
              <p key={c.id}>
                {c.id} · Cash-out {clock(c.event_time)} · Record received{" "}
                {clock(c.observed_at)}.{" "}
                {record[mode]
                  ? "First review " +
                    clock(record.observed_at) +
                    " · " +
                    Math.abs(c.lead_seconds) +
                    " seconds " +
                    (c.lead_seconds >= 0 ? "before" : "after") +
                    " cash-out."
                  : "This policy did not open a review."}
              </p>
            ))
          ) : (
            <p>No cash-out is present in the disclosed records.</p>
          )}
        </div>
      )}
    </section>
  );
}
export function LedgerDesk() {
  const [home, setHome] = useState("A"),
    [source, setSource] = useState("A"),
    [received, setReceived] = useState("");
  const [file, setFile] = useState<File>(),
    [queue, setQueue] = useState<Queue>({ cases: [], audit: [] });
  const [detail, setDetail] = useState<Detail>(),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const [policy, setPolicy] = useState<"fixed" | "behavioral">("behavioral");
  const [page, setPage] = useState(0);
  const refresh = async () => {
    setQueue(await ledgerRequest<Queue>({ op: "queue", home }));
    setPage(0);
  };
  useEffect(() => {
    let active = true;
    setDetail(undefined);
    setQueue({ cases: [], audit: [] });
    setNotice("");
    setPage(0);
    if (home.trim())
      ledgerRequest<Queue>({ op: "queue", home })
        .then((r) => {
          if (active) setQueue(r);
        })
        .catch((e) => {
          if (active) setNotice(String(e));
        });
    return () => {
      active = false;
    };
  }, [home]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function load(text: string, bank: string, time: string) {
    const receipt = await ledgerRequest<Receipt>({
      op: "import",
      home,
      source: bank,
      received: time,
      text,
    });
    await refresh();
    if (detail)
      setDetail(
        await ledgerRequest<Detail>({ op: "detail", home, id: detail.id }),
      );
    setNotice(
      receipt.accepted +
        " added · " +
        receipt.duplicates +
        " duplicates · " +
        receipt.out_of_scope +
        " outside source bank",
    );
  }
  async function example(part: "home" | "partner") {
    const res = await fetch("/examples/" + part + ".csv");
    if (!res.ok) throw new Error("Cannot load example");
    await load(
      await res.text(),
      part === "home" ? "A" : "B",
      part === "home" ? "" : "2025-05-08T17:44:00Z",
    );
  }
  const candidates = queue.cases.filter((c) => c[policy]);
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <div className="space-y-6 max-w-5xl mx-auto p-5 sm:p-9">
        <a className="text-teal-800 underline" href="/">
          ← Investigation desk
        </a>
        <header>
          <h1 className="text-3xl font-bold">Ledger intake</h1>
          <p>
            {persistent
              ? "Local investigation database · Imports persist across sessions."
              : "Public demo · CSV processing runs in this browser tab. Ledger and reviews are saved in this browser. The first load downloads the Python runtime."}
          </p>
        </header>
        <fieldset disabled={busy} className="space-y-4 border bg-white p-4">
          <legend className="font-semibold">Institution and source</legend>
          <div className="flex gap-3 flex-wrap">
            <label>
              Home bank{" "}
              <input
                className={btn}
                value={home}
                onChange={(e) => setHome(e.target.value)}
              />
            </label>
            <label>
              Source bank{" "}
              <input
                className={btn}
                value={source}
                onChange={(e) => setSource(e.target.value)}
              />
            </label>
          </div>
          {source !== home && (
            <label className="block">
              Partner response received (ISO timestamp with UTC offset){" "}
              <input
                className={btn}
                value={received}
                placeholder="2025-05-08T17:44:00Z"
                onChange={(e) => setReceived(e.target.value)}
              />
            </label>
          )}
          <label
            className="block border-2 border-dashed p-4"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              setFile(e.dataTransfer.files[0]);
            }}
          >
            Drop a ledger CSV or{" "}
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </label>
          <p>
            Canonical ledger or IBM HI-Small CSV · up to 10,000 rows and 8 MB.
            For IBM use an exact bank code from the file.
          </p>
          <button
            className={btn}
            disabled={
              !file || !home || !source || (source !== home && !received)
            }
            onClick={() =>
              run(async () => {
                if (file!.size > 8000000) throw new Error("File exceeds 8 MB");
                await load(await file!.text(), source, received);
              })
            }
          >
            Import {file?.name || "ledger"}
          </button>
          <div className="flex gap-2 flex-wrap">
            <button
              className={btn}
              disabled={home !== "A"}
              onClick={() => run(() => example("home"))}
            >
              Load fictional bank A example
            </button>
            <button
              className={btn}
              disabled={home !== "A"}
              onClick={() => run(() => example("partner"))}
            >
              Add fictional bank B response
            </button>
          </div>
        </fieldset>
        <p role="status">{busy ? "Processing…" : notice}</p>
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Discovered cases</h2>
          <label>
            Queue policy{" "}
            <select
              className={btn}
              value={policy}
              onChange={(e) => {
                setPolicy(e.target.value as typeof policy);
                setPage(0);
              }}
            >
              <option value="behavioral">V2 · behavioral</option>
              <option value="fixed">V1 · fixed</option>
            </select>
          </label>
          <p>
            {candidates.length}{" "}
            {candidates.length === 1
              ? "candidate qualifies"
              : "candidates qualify"}{" "}
            for review.
          </p>
          <div className="divide-y bg-white">
            {candidates.slice(page * 20, page * 20 + 20).map((c) => (
              <button
                disabled={busy}
                className="block text-left w-full p-2 hover:bg-teal-50 break-all"
                key={c.id}
                onClick={() =>
                  run(async () =>
                    setDetail(
                      await ledgerRequest<Detail>({
                        op: "detail",
                        home,
                        id: c.id,
                      }),
                    ),
                  )
                }
              >
                <b>{c.account[1]}</b> · {c.seed} · {clock(c.observed_at)} ·{" "}
                {pct(c.ratio)} onward · {c.state || "Open"} · Assigned: {c.assigned_to || "Unassigned"} · r{c.review_revision ?? 0}
              </button>
            ))}
          </div>
          {candidates.length > 20 && (
            <div>
              <button
                className={btn}
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                Previous page
              </button>{" "}
              <button
                className={btn}
                disabled={(page + 1) * 20 >= candidates.length}
                onClick={() => setPage(page + 1)}
              >
                Next page
              </button>
            </div>
          )}
        </section>
        {detail && (
          <DeskReplay
            key={detail.id + "-" + detail.events.length}
            record={detail}
            home={home}
            onRecordChanged={setDetail}
          />
        )}
        <section>
          <h2 className="font-semibold">Import history</h2>
          {queue.audit.map((r, i) => (
            <p key={i}>
              {r.source_bank} · {r.accepted} records ·{" "}
              {r.partner_received_at
                ? clock(r.partner_received_at)
                : "Home ledger"}
            </p>
          ))}
        </section>
      </div>
    </main>
  );
}
