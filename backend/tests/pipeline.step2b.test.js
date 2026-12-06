import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipeline } from "../src/pipeline/pipeline.js";
import { AlwaysTaken, AlwaysNotTaken } from "../src/pipeline/_stubs.js";

const BASE = 0x00400000;
const at = (i) => BASE + 4 * i;

function makeProgram(list) {
  return {
    instructions: list.map((ins, i) => ({
      index: i, pc: at(i), line: i + 1,
      rs: null, rt: null, rd: null, imm: null, targetAddress: null,
      ...ins,
    })),
  };
}
const T = { t0: 8, t1: 9, t2: 10, t3: 11 };
const NOP = { op: "NOP", text: "nop" };

const loop = makeProgram([
  { op: "ADDI", rt: T.t1, rs: 0, imm: 3, text: "addi $t1, $zero, 3" },
  NOP,
  NOP,
  { op: "ADDI", rt: T.t0, rs: T.t0, imm: 1, text: "addi $t0, $t0, 1" },
  NOP,
  NOP,
  { op: "BNE", rs: T.t0, rt: T.t1, targetAddress: at(3), text: "bne $t0, $t1, LOOP" },
  { op: "ADDI", rt: T.t2, rs: 0, imm: 9, text: "addi $t2, $zero, 9" },
]);

test("loop gives correct results with Always Taken", () => {
  const { final } = createPipeline({ program: loop, predictor: new AlwaysTaken() }).run();
  assert.equal(final.registers["$t0"], 3);
  assert.equal(final.registers["$t2"], 9);
  assert.equal(final.branches, 3);
  assert.equal(final.mispredictions, 1);
});

test("loop gives correct results with Always Not Taken", () => {
  const { final } = createPipeline({ program: loop, predictor: new AlwaysNotTaken() }).run();
  assert.equal(final.registers["$t0"], 3);
  assert.equal(final.registers["$t2"], 9);
  assert.equal(final.branches, 3);
  assert.equal(final.mispredictions, 2);
});

test("each misprediction costs exactly 2 cycles", () => {
  const retired = 16;
  const a = createPipeline({ program: loop, predictor: new AlwaysTaken() }).run().final;
  const n = createPipeline({ program: loop, predictor: new AlwaysNotTaken() }).run().final;
  assert.equal(a.retired, retired);
  assert.equal(n.retired, retired);
  assert.equal(a.cycles, retired + 4 + 2 * 1);
  assert.equal(n.cycles, retired + 4 + 2 * 2);
});

test("flushed instructions never change registers", () => {
  const { snapshots } = createPipeline({ program: loop, predictor: new AlwaysNotTaken() }).run();
  const firstMiss = snapshots.find((s) => s.branchResolved && !s.branchResolved.correct);
  assert.ok(firstMiss.flush.flushedIndexes.includes(7));
  const before = snapshots.filter((s) => s.cycle < 20);
  for (const s of before) assert.equal(s.registers["$t2"], 0);
});

test("misprediction snapshot marks IF and ID as invalid", () => {
  const { snapshots } = createPipeline({ program: loop, predictor: new AlwaysTaken() }).run();
  const miss = snapshots.find((s) => s.branchResolved && !s.branchResolved.correct);
  assert.equal(miss.branchResolved.predicted, true);
  assert.equal(miss.branchResolved.actual, false);
  assert.equal(miss.stages.IF.valid, false);
  assert.equal(miss.stages.ID.valid, false);
  assert.deepEqual(miss.flush.flushedIndexes.sort(), [3, 4]);
});

test("correct prediction does not flush", () => {
  const { snapshots } = createPipeline({ program: loop, predictor: new AlwaysTaken() }).run();
  const hits = snapshots.filter((s) => s.branchResolved && s.branchResolved.correct);
  assert.equal(hits.length, 2);
  for (const s of hits) assert.equal(s.flush, null);
});

test("predictor.update receives the real outcomes in order", () => {
  const seen = [];
  const spy = { predict: () => true, update: (pc, taken) => seen.push(taken), getState: () => ({}) };
  createPipeline({ program: loop, predictor: spy }).run();
  assert.deepEqual(seen, [true, true, false]);
});

test("prediction is stored on the fetched branch", () => {
  const { snapshots } = createPipeline({ program: loop, predictor: new AlwaysTaken() }).run();
  const s = snapshots.find((x) => x.stages.IF && x.stages.IF.index === 6);
  assert.deepEqual(s.stages.IF.prediction, { taken: true });
});
