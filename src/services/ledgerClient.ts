export const persistent = import.meta.env.VITE_SCRN_API === "1";
type ReviewSubmission = {
  expected_revision: number;
  actor: string;
  action: "Confirm" | "Dismiss" | "Escalate" | "Need more information" | "Assign" | "Unassign";
  assigned_to?: string;
  rationale: string;
  evidence_refs: string[];
  hypothesis?: string;
};
type Request = {
  op: "import" | "queue" | "detail" | "compare" | "review";
  home: string;
  source?: string;
  received?: string;
  text?: string;
  id?: string;
  review?: ReviewSubmission;
};
type WorkerReply<T> = { value: T; workspace: unknown; error?: string };

let worker: Worker | undefined;
let sequence: Promise<unknown> = Promise.resolve();
const DATABASE = "begins-ledger-workspaces";
const STORE = "workspaces";

function openWorkspaceDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser does not support persistent local ledger storage."));
      return;
    }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Cannot open local ledger storage."));
  });
}

async function readWorkspace(home: string): Promise<unknown> {
  const db = await openWorkspaceDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readonly");
    const request = transaction.objectStore(STORE).get(home);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error ?? new Error("Cannot read the local ledger workspace."));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => {
      db.close();
      reject(transaction.error ?? new Error("Cannot read the local ledger workspace."));
    };
  });
}

async function writeWorkspace(
  home: string,
  workspace: unknown,
  expectedVersion: number,
): Promise<void> {
  const db = await openWorkspaceDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const current = store.get(home);
    current.onsuccess = () => {
      const actualVersion = Number(current.result?._writeVersion ?? 0);
      if (actualVersion !== expectedVersion) {
        const conflict = new Error(
          "Workspace changed in another tab. Reload the latest case record before saving again.",
        ) as Error & { status?: number };
        conflict.status = 409;
        reject(conflict);
        transaction.abort();
        return;
      }
      store.put(
        { ...(workspace as Record<string, unknown>), _writeVersion: actualVersion + 1 },
        home,
      );
    };
    current.onerror = () => {
      reject(current.error ?? new Error("Cannot check the local ledger workspace version."));
      transaction.abort();
    };
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => {
      db.close();
      reject(transaction.error ?? new Error("Cannot persist the local ledger workspace."));
    };
    transaction.onabort = () => {
      db.close();
      reject(transaction.error ?? new Error("Cannot persist the local ledger workspace."));
    };
  });
}

function withWorkspaceLock<T>(home: string, action: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("begins-ledger-workspace-" + home, { mode: "exclusive" }, action);
  }
  return action();
}

async function runLocal<T>(request: Request): Promise<T> {
  return withWorkspaceLock(request.home, async () => {
    const workspace = await readWorkspace(request.home);
    const expectedVersion = Number((workspace as { _writeVersion?: number } | null)?._writeVersion ?? 0);
    const response = await new Promise<WorkerReply<T>>((resolve, reject) => {
      worker ??= new Worker(new URL("./ledgerWorker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = ({ data }: MessageEvent<WorkerReply<T>>) => {
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      worker.onerror = (event) => {
        worker?.terminate();
        worker = undefined;
        reject(new Error(event.message));
      };
      worker.postMessage({ ...request, workspace });
    });
    await writeWorkspace(request.home, response.workspace, expectedVersion);
    return response.value;
  });
}

export function ledgerRequest<T>(request: Request): Promise<T> {
  if (!persistent) {
    const next = sequence.then(() => runLocal<T>(request), () => runLocal<T>(request));
    sequence = next;
    return next;
  }

  const query = new URLSearchParams({ home: request.home });
  let path = "/api/discovery";
  let init: RequestInit = {};
  if (request.op === "import") {
    query.set("source", request.source!);
    query.set("received_at", request.received || "");
    path = "/api/ingest/csv";
    init = {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: request.text,
    };
  } else if (request.op === "compare") {
    path = "/api/discovery-compare";
    init = {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: request.text,
    };
  } else if (request.op === "detail") {
    path += "/" + encodeURIComponent(request.id!);
  } else if (request.op === "review") {
    path += "/" + encodeURIComponent(request.id!) + "/review";
    init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request.review),
    };
  }

  return fetch(path + "?" + query, init).then(async (response) => {
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.detail || String(response.status));
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    return data as T;
  });
}
