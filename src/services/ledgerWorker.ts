import contextual_request from "../../backend/services/contextual_request.py?raw";
import contextual_demo from "../../backend/services/contextual_demo.py?raw";
import contextual from "../../backend/services/contextual.py?raw";
import dispatcher from "../../backend/services/browser_dispatch.py?raw";
import ledger from "../../backend/services/ledger.py?raw";
import assembler from "../../backend/services/case_assembler.py?raw";
import discovery from "../../backend/services/discovery.py?raw";
import caseRecord from "../../backend/services/case_record.py?raw";

const indexURL = new URL("/runtime/pyodide-0.27.7/", self.location.origin).href;
async function start() {
  const { loadPyodide } = await import(
    /* @vite-ignore */ indexURL + "pyodide.mjs"
  );
  const py = await loadPyodide({ indexURL });
  py.FS.mkdirTree("/home/pyodide/backend/services");
  for (const [path, contents] of Object.entries({
    __init__: "",
    "services/__init__": "",
    "services/contextual": contextual,
    "services/contextual_demo": contextual_demo,
    "services/contextual_request": contextual_request,
    "services/ledger": ledger,
    "services/browser_dispatch": dispatcher,
    "services/case_assembler": assembler,
    "services/discovery": discovery,
    "services/case_record": caseRecord,
  })) {
    py.FS.writeFile("/home/pyodide/backend/" + path + ".py", contents);
  }
  py.runPython("import json; from backend.services.browser_dispatch import dispatch");
  return py;
}
let runtime: ReturnType<typeof start> | undefined;
self.onmessage = async ({ data }) => {
  try {
    const py = await (runtime ??= start().catch((error) => {
      runtime = undefined;
      throw error;
    }));
    py.globals.set("request_json", JSON.stringify(data));
    const response = JSON.parse(
      py.runPython("json.dumps(dispatch(json.loads(request_json)))"),
    );
    self.postMessage(response);
  } catch (error) {
    self.postMessage({
      error: String(error).split("\n").filter(Boolean).at(-1),
    });
  }
};
