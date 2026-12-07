import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipeline, computeMetrics } from "../src/pipeline/index.js";
import { AlwaysTaken, AlwaysNotTaken, TwoBit } from "../src/pipeline/_stubs.js";

const at = (i) => 0x00400000 + 4 * i;
const addi = (rt, rs, imm) => ({ op: "ADDI", rt, rs, imm, text: "addi" });
const nested = [
  addi(10, 0, 0), addi(11, 0, 2), addi(8, 0, 0), addi(9, 0, 4), addi(8, 8, 1),
  { op: "BNE", rs: 8, rt: 9, targetAddress: at(4), text: "bne" },
  addi(10, 10, 1),
  { op: "BNE", rs: 10, rt: 11, targetAddress: at(2), text: "bne" },
];
const program = {
  instructions: nested.map((o, i) => ({ rs: null, rt: null, rd: null, imm: null, targetAddress: null, ...o, index: i, pc: at(i) })),
};
const metricsFor = (predictor, config) => computeMetrics(createPipeline({ program, predictor, config }).run());

test("metrics have the agreed fields", () => {
  const m = metricsFor(new TwoBit());
  assert.deepEqual(Object.keys(m).sort(), [
    "CPI", "IPC", "accuracy", "branches", "fetched", "flushedInstructions",
    "mispredictionRate", "mispredictions", "retiredInstructions", "stallCycles", "totalCycles",
  ]);
});

test("metrics for the nested loop with 2-bit", () => {
  const m = metricsFor(new TwoBit());
  assert.equal(m.totalCycles, 38);
  assert.equal(m.retiredInstructions, 26);
  assert.equal(m.fetched, 34);
  assert.equal(m.flushedInstructions, 8);
  assert.equal(m.CPI, 1.46);
  assert.equal(m.IPC, 0.68);
  assert.equal(m.branches, 10);
  assert.equal(m.mispredictions, 5);
  assert.equal(m.accuracy, 50);
  assert.equal(m.mispredictionRate, 50);
});

test("metrics from snapshots agree with final", () => {
  for (const P of [AlwaysTaken, AlwaysNotTaken, TwoBit]) {
    const result = createPipeline({ program, predictor: new P() }).run();
    const m = computeMetrics(result);
    assert.equal(m.totalCycles, result.final.cycles);
    assert.equal(m.retiredInstructions, result.final.retired);
    assert.equal(m.flushedInstructions, result.final.flushed);
    assert.equal(m.stallCycles, result.final.stallCycles);
    assert.equal(m.mispredictions, result.final.mispredictions);
  }
});

test("fewer mispredictions means fewer cycles", () => {
  const a = metricsFor(new AlwaysTaken());
  const n = metricsFor(new AlwaysNotTaken());
  assert.ok(a.mispredictions < n.mispredictions);
  assert.ok(a.totalCycles < n.totalCycles);
  assert.ok(a.CPI < n.CPI);
});

test("program with no branches: accuracy 0 and no division by zero", () => {
  const p = { instructions: [{ ...addi(8, 0, 1), index: 0, pc: at(0), rd: null, targetAddress: null }] };
  const m = computeMetrics(createPipeline({ program: p }).run());
  assert.equal(m.branches, 0);
  assert.equal(m.accuracy, 0);
  assert.equal(m.CPI, 5);
});

test("empty program: all zeros", () => {
  const m = computeMetrics(createPipeline({ program: { instructions: [] } }).run());
  assert.equal(m.totalCycles, 0);
  assert.equal(m.CPI, 0);
  assert.equal(m.IPC, 0);
});
