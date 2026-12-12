const BASE = process.argv[2] || "http://localhost:3001";

let passed = 0;
let failed = 0;
const C = { green: "\x1b[32m", red: "\x1b[31m", dim: "\x1b[2m", reset: "\x1b[0m" };

function check(name, condition, detail = "") {
  if (condition) { passed++; console.log(`${C.green}  ✔ ${name}${C.reset}`); }
  else { failed++; console.log(`${C.red}  ✖ ${name}${detail ? `  (${detail})` : ""}${C.reset}`); }
}

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, body: json };
}

async function main() {
  console.log(`\nChecking API at ${BASE}\n`);

  try { await fetch(BASE + "/api/samples"); }
  catch { console.log(`${C.red}Server is not running at ${BASE}. Start it with: npm start${C.reset}\n`); process.exit(1); }

  console.log("GET /api/samples");
  const s = await call("GET", "/api/samples");
  check("status 200", s.status === 200, `got ${s.status}`);
  check("returns a list", Array.isArray(s.body), typeof s.body);
  const list = Array.isArray(s.body) ? s.body : [];
  check("each sample has id, name, description, source",
    list.length > 0 && list.every((x) => x.id && x.name && "description" in x && typeof x.source === "string"));
  const nested = list.find((x) => x.id === "nested-loop")?.source;
  const loadUse = list.find((x) => x.id === "load-use")?.source;
  check("has the nested-loop sample", !!nested);
  check("has the load-use sample", !!loadUse);
  if (!nested) { summary(); return; }

  console.log("\nPOST /api/compile");
  const c = await call("POST", "/api/compile", { source: nested });
  check("status 200 and ok", c.status === 200 && c.body?.ok === true, `got ${c.status}`);
  check("8 instructions", c.body?.stats?.instructions === 8, `got ${c.body?.stats?.instructions}`);
  check("2 labels", c.body?.stats?.labels === 2, `got ${c.body?.stats?.labels}`);
  check("instructions have pc, op, text", c.body?.instructions?.every((i) => typeof i.pc === "number" && i.op && i.text));
  const e1 = await call("POST", "/api/compile", { source: "   " });
  check("empty source → 400 EMPTY_SOURCE", e1.status === 400 && e1.body?.error?.code === "EMPTY_SOURCE", `${e1.status} ${e1.body?.error?.code}`);
  const e2 = await call("POST", "/api/compile", { source: "li $t0, 1\nli $t1, 2\nadd $t2, $t0, $t99" });
  check("bad code → 400 COMPILE_ERROR with line", e2.status === 400 && e2.body?.error?.code === "COMPILE_ERROR" && e2.body?.error?.details?.[0]?.line > 0,
    `${e2.status} ${e2.body?.error?.code}`);
  const e3 = await call("POST", "/api/compile", {});
  check("missing body field → 400, server still alive", e3.status === 400, `got ${e3.status}`);

  console.log("\nPOST /api/run");
  const r = await call("POST", "/api/run", { source: nested, predictors: ["alwaysTaken", "twoBit", "alwaysNotTaken"] });
  check("status 200 and ok", r.status === 200 && r.body?.ok === true, `got ${r.status}`);
  check("26 instructions executed", r.body?.execution?.instructionsExecuted === 26, `got ${r.body?.execution?.instructionsExecuted}`);
  check("trace has 10 branches", r.body?.trace?.length === 10, `got ${r.body?.trace?.length}`);
  const pattern = r.body?.trace?.map((t) => (t.taken ? "T" : "N")).join("");
  check("trace pattern TTTNTTTTNN", pattern === "TTTNTTTTNN", `got ${pattern}`);
  const acc = Object.fromEntries((r.body?.results ?? []).map((x) => [x.predictor, x.accuracy]));
  check("accuracy alwaysTaken 70, twoBit 50, alwaysNotTaken 30",
    acc.alwaysTaken === 70 && acc.twoBit === 50 && acc.alwaysNotTaken === 30, JSON.stringify(acc));
  check("winner alwaysTaken", r.body?.winner === "alwaysTaken", `got ${r.body?.winner}`);
  check("perBranch has stateBefore and stateAfter",
    r.body?.results?.[1]?.perBranch?.[0]?.stateBefore && r.body?.results?.[1]?.perBranch?.[0]?.stateAfter);
  const e4 = await call("POST", "/api/run", { source: nested, predictors: ["magic"] });
  check("unknown predictor → 400 UNKNOWN_PREDICTOR", e4.status === 400 && e4.body?.error?.code === "UNKNOWN_PREDICTOR", `${e4.status} ${e4.body?.error?.code}`);
  const e5 = await call("POST", "/api/run", { source: nested, predictors: ["twoBit"], config: { tableSize: 7 } });
  check("tableSize 7 → 400 INVALID_CONFIG", e5.status === 400 && e5.body?.error?.code === "INVALID_CONFIG", `${e5.status} ${e5.body?.error?.code}`);

  console.log("\nPOST /api/pipeline");
  const p = await call("POST", "/api/pipeline", { source: nested, predictor: "twoBit" });
  check("status 200 and ok", p.status === 200 && p.body?.ok === true, `got ${p.status}`);
  check("38 snapshots", p.body?.snapshots?.length === 38, `got ${p.body?.snapshots?.length}`);
  check("metrics CPI 1.46", p.body?.metrics?.CPI === 1.46, `got ${p.body?.metrics?.CPI}`);
  check("metrics totalCycles 38, retired 26", p.body?.metrics?.totalCycles === 38 && p.body?.metrics?.retiredInstructions === 26);
  check("matches reference", p.body?.check?.matchesReference === true);
  const snap = p.body?.snapshots?.[7];
  check("cycle 8 has the misprediction and flush", snap?.branchResolved?.correct === false && snap?.flush?.flushedIndexes?.length === 2);
  const on = await call("POST", "/api/pipeline", { source: loadUse, predictor: "twoBit" });
  const off = await call("POST", "/api/pipeline", { source: loadUse, predictor: "twoBit", config: { forwarding: false } });
  check("load-use: 10 cycles with forwarding", on.body?.metrics?.totalCycles === 10, `got ${on.body?.metrics?.totalCycles}`);
  check("load-use: 17 cycles without forwarding", off.body?.metrics?.totalCycles === 17, `got ${off.body?.metrics?.totalCycles}`);
  const e6 = await call("POST", "/api/pipeline", { source: nested, predictor: "twoBit", config: { forwarding: "yes" } });
  check("forwarding \"yes\" → 400 INVALID_CONFIG", e6.status === 400 && e6.body?.error?.code === "INVALID_CONFIG", `${e6.status} ${e6.body?.error?.code}`);

  console.log("\nPOST /api/pipeline/compare");
  const k = await call("POST", "/api/pipeline/compare", { source: nested, predictors: ["alwaysTaken", "alwaysNotTaken", "twoBit"] });
  check("status 200 and ok", k.status === 200 && k.body?.ok === true, `got ${k.status}`);
  check("3 results", k.body?.results?.length === 3, `got ${k.body?.results?.length}`);
  check("no snapshots in compare", !(k.body?.results ?? []).some((x) => "snapshots" in x || "snapshots" in (x.metrics ?? {})));
  const cyc = Object.fromEntries((k.body?.results ?? []).map((x) => [x.predictor, x.metrics?.totalCycles]));
  check("cycles alwaysTaken 34, twoBit 38, alwaysNotTaken 44",
    cyc.alwaysTaken === 34 && cyc.twoBit === 38 && cyc.alwaysNotTaken === 44, JSON.stringify(cyc));
  check("winner alwaysTaken", k.body?.winner === "alwaysTaken", `got ${k.body?.winner}`);

  console.log("\nOther");
  const n = await call("GET", "/api/does-not-exist");
  check("unknown route → 404", n.status === 404, `got ${n.status}`);
  const res = await fetch(BASE + "/api/samples", { method: "OPTIONS", headers: { Origin: "http://localhost:5173", "Access-Control-Request-Method": "POST" } });
  check("CORS enabled for the frontend", !!res.headers.get("access-control-allow-origin"), "no Access-Control-Allow-Origin header");

  summary();
}

function summary() {
  console.log(`\n${failed ? C.red : C.green}${passed} passed, ${failed} failed${C.reset}\n`);
  process.exit(failed ? 1 : 0);
}

main();
