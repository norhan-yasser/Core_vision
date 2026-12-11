import { test } from "node:test";
import assert from "node:assert/strict";
import * as h from "../src/server/handlers.js";
import { SAMPLES } from "../src/samples/index.js";

const nested = SAMPLES.find((s) => s.id === "nested-loop").source;
const loadUse = SAMPLES.find((s) => s.id === "load-use").source;

test("GET /api/samples returns the sample list", () => {
  const { status, body } = h.samples();
  assert.equal(status, 200);
  assert.equal(body.length, 7);
  assert.deepEqual(Object.keys(body[0]).sort(), ["description", "id", "name", "source"]);
});

test("compile: ok shape", () => {
  const { status, body } = h.compile({ source: nested });
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.stats.instructions, 8);
  assert.equal(body.stats.labels, 2);
});

test("compile: empty source is 400 EMPTY_SOURCE", () => {
  const { status, body } = h.compile({ source: "  " });
  assert.equal(status, 400);
  assert.equal(body.error.code, "EMPTY_SOURCE");
});

test("compile: an unknown register gives COMPILE_ERROR on its line", () => {
  const { status, body } = h.compile({ source: "li $t0, 1\nli $t1, 2\nadd $t2, $t0, $t99" });
  assert.equal(status, 400);
  assert.equal(body.error.code, "COMPILE_ERROR");
  assert.equal(body.error.details[0].line, 3);
});

test("run: trace of the nested loop and accuracy per predictor", () => {
  const { status, body } = h.run({ source: nested, predictors: ["alwaysTaken", "twoBit", "alwaysNotTaken"] });
  assert.equal(status, 200);
  assert.equal(body.execution.instructionsExecuted, 26);
  assert.deepEqual(body.trace.map((t) => t.taken), [true, true, true, false, true, true, true, true, false, false]);
  const acc = Object.fromEntries(body.results.map((r) => [r.predictor, r.accuracy]));
  assert.deepEqual(acc, { alwaysTaken: 70, twoBit: 50, alwaysNotTaken: 30 });
  assert.equal(body.winner, "alwaysTaken");
  assert.equal(body.results[1].perBranch.length, 10);
});

test("run: unknown predictor is 400", () => {
  const { status, body } = h.run({ source: nested, predictors: ["magic"] });
  assert.equal(status, 400);
  assert.equal(body.error.code, "UNKNOWN_PREDICTOR");
});

test("run: bad tableSize is 400 INVALID_CONFIG", () => {
  const { status, body } = h.run({ source: nested, predictors: ["twoBit"], config: { tableSize: 7 } });
  assert.equal(status, 400);
  assert.equal(body.error.code, "INVALID_CONFIG");
});

test("pipeline: snapshots, metrics and reference check", () => {
  const { status, body } = h.pipeline({ source: nested, predictor: "twoBit" });
  assert.equal(status, 200);
  assert.equal(body.snapshots.length, 38);
  assert.equal(body.metrics.CPI, 1.46);
  assert.equal(body.check.matchesReference, true);
});

test("pipeline: load-use sample with forwarding off", () => {
  const on = h.pipeline({ source: loadUse, predictor: "twoBit" }).body;
  const off = h.pipeline({ source: loadUse, predictor: "twoBit", config: { forwarding: false } }).body;
  assert.equal(on.metrics.totalCycles, 10);
  assert.equal(off.metrics.totalCycles, 17);
  assert.equal(on.final.memory["0x10010004"], 21);
});

test("pipeline/compare: metrics only and a winner", () => {
  const { status, body } = h.pipelineCompare({ source: nested, predictors: ["alwaysTaken", "alwaysNotTaken", "twoBit", "gshare"] });
  assert.equal(status, 200);
  assert.equal(body.results.length, 4);
  assert.ok(!("snapshots" in body.results[0]));
  assert.equal(body.winner, "alwaysTaken");
});
