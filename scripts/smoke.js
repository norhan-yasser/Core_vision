#!/usr/bin/env node
/**
 * Smoke test for the Core_vision API server.
 *
 * Assumes the server is ALREADY RUNNING (no server is started here).
 *   base URL: http://localhost:3001  — override with the API_URL env var
 *
 * Plain Node 18+, built-in fetch, zero dependencies. Read-only against the API.
 * Prints a check/cross line for every assertion; exits 1 if anything failed.
 */
import { isDeepStrictEqual } from "node:util";

const API_URL = (process.env.API_URL ?? "http://localhost:3001").replace(/\/+$/, "");

let checks = 0;
let failures = 0;

const fmt = (v) => {
  try { return JSON.stringify(v); } catch { return String(v); }
};

function check(label, actual, expected) {
  checks++;
  if (isDeepStrictEqual(actual, expected)) {
    console.log(`✓ ${label}`);
  } else {
    failures++;
    console.log(`✗ ${label} — expected ${fmt(expected)}, got ${fmt(actual)}`);
  }
}

async function request(method, path, body) {
  const res = await fetch(API_URL + path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, body: json };
}

const findSample = (list, ...needles) =>
  list.find((s) => {
    const hay = `${s?.id ?? ""} ${s?.name ?? ""}`.toLowerCase();
    return needles.some((n) => hay.includes(n));
  });

async function main() {
  console.log(`Smoke test → ${API_URL}\n`);

  // 1. GET /api/samples — find "Nested loops" + "Load-use", keep their source.
  const samplesRes = await request("GET", "/api/samples");
  const samples = Array.isArray(samplesRes.body) ? samplesRes.body : [];
  const nested = findSample(samples, "nested-loop", "nested loops", "nested loop");
  const loadUse = findSample(samples, "load-use", "load use");
  check("GET /api/samples returns a list", samples.length > 0, true);
  check('found "Nested loops" sample', Boolean(nested), true);
  check('found "Load-use" sample', Boolean(loadUse), true);
  if (!nested || !loadUse) return;

  const nestedSource = nested.source;
  const loadUseSource = loadUse.source;

  // 2. POST /api/compile — Nested loops.
  const compiled = await request("POST", "/api/compile", { source: nestedSource });
  check("POST /api/compile ok === true", compiled.body?.ok, true);
  check("POST /api/compile returns 8 instructions", compiled.body?.instructions?.length, 8);

  // 3. POST /api/run — predictors alwaysTaken / twoBit / alwaysNotTaken.
  const predictors = ["alwaysTaken", "twoBit", "alwaysNotTaken"];
  const run = await request("POST", "/api/run", { source: nestedSource, predictors });
  const results = Array.isArray(run.body?.results) ? run.body.results : [];
  const accuracy = Object.fromEntries(results.map((r) => [r?.predictor, r?.accuracy]));
  check("POST /api/run ok === true", run.body?.ok, true);
  check("26 instructions executed", run.body?.execution?.instructionsExecuted, 26);
  check("10 branches", run.body?.trace?.length, 10);
  check("accuracy alwaysTaken = 70", accuracy.alwaysTaken, 70);
  check("accuracy twoBit = 50", accuracy.twoBit, 50);
  check("accuracy alwaysNotTaken = 30", accuracy.alwaysNotTaken, 30);

  // 4. POST /api/pipeline — twoBit, forwarding on.
  const pipeline = await request("POST", "/api/pipeline", {
    source: nestedSource,
    predictor: "twoBit",
    config: { forwarding: true },
  });
  check("POST /api/pipeline ok === true", pipeline.body?.ok, true);
  check("38 snapshots", pipeline.body?.snapshots?.length, 38);
  check("metrics.CPI = 1.46", pipeline.body?.metrics?.CPI, 1.46);
  check("check.matchesReference === true", pipeline.body?.check?.matchesReference, true);

  // 5. POST /api/pipeline/compare — alwaysTaken / alwaysNotTaken / twoBit.
  const comparePredictors = ["alwaysTaken", "alwaysNotTaken", "twoBit"];
  const compare = await request("POST", "/api/pipeline/compare", {
    source: nestedSource,
    predictors: comparePredictors,
  });
  const compareResults = Array.isArray(compare.body?.results) ? compare.body.results : [];
  check("POST /api/pipeline/compare ok === true", compare.body?.ok, true);
  check("3 results", compareResults.length, 3);
  check(
    "valid winner",
    typeof compare.body?.winner === "string" && comparePredictors.includes(compare.body.winner),
    true,
  );

  // 6. POST /api/pipeline — Load-use source, forwarding on (10) vs off (17).
  const loadOn = await request("POST", "/api/pipeline", {
    source: loadUseSource,
    predictor: "twoBit",
    config: { forwarding: true },
  });
  const loadOff = await request("POST", "/api/pipeline", {
    source: loadUseSource,
    predictor: "twoBit",
    config: { forwarding: false },
  });
  check("POST /api/pipeline (load-use) ok === true, forwarding on", loadOn.body?.ok, true);
  check("POST /api/pipeline (load-use) ok === true, forwarding off", loadOff.body?.ok, true);
  check("load-use: 10 total cycles with forwarding", loadOn.body?.metrics?.totalCycles, 10);
  check("load-use: 17 total cycles without forwarding", loadOff.body?.metrics?.totalCycles, 17);
}

main()
  .catch((e) => {
    checks++;
    failures++;
    console.log(`✗ smoke test aborted — ${e?.message ?? e}`);
  })
  .finally(() => {
    console.log(`\n${checks - failures}/${checks} checks passed`);
    if (failures > 0) {
      console.log(`${failures} check(s) FAILED`);
      process.exitCode = 1;
    }
  });
