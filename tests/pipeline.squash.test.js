import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipeline } from "../src/pipeline/index.js";

const at = (i) => 0x00400000 + 4 * i;
const build = (rows) => ({
  instructions: rows.map((o, i) => ({ rs: null, rt: null, rd: null, imm: null, targetAddress: null, ...o, index: i, pc: at(i) })),
});

const jrSkipsOne = build([
  { op: "LUI", rt: 31, imm: 0x0040, text: "lui $ra, 0x40" },
  { op: "ORI", rt: 31, rs: 31, imm: 0x0010, text: "ori $ra, $ra, 0x10" },
  { op: "JR", rs: 31, text: "jr $ra" },
  { op: "ADDI", rt: 8, rs: 0, imm: 99, text: "addi $t0, $zero, 99" },
  { op: "BNE", rs: 0, rt: 0, targetAddress: at(0), text: "bne $zero, $zero, START" },
  { op: "ADDI", rt: 10, rs: 0, imm: 5, text: "addi $t2, $zero, 5" },
  { op: "ADDI", rt: 9, rs: 0, imm: 7, text: "addi $t1, $zero, 7" },
]);

const noFlush = build([
  { op: "LUI", rt: 31, imm: 0x0040, text: "lui $ra, 0x40" },
  { op: "ORI", rt: 31, rs: 31, imm: 0x000c, text: "ori $ra, $ra, 0xc" },
  { op: "JR", rs: 31, text: "jr $ra" },
  { op: "BNE", rs: 0, rt: 0, targetAddress: at(0), text: "bne $zero, $zero, START" },
  { op: "ADDI", rt: 8, rs: 0, imm: 1, text: "addi $t0, $zero, 1" },
]);

const mispredict = build([
  { op: "BEQ", rs: 0, rt: 0, targetAddress: at(3), text: "beq $zero, $zero, L" },
  { op: "ADDI", rt: 8, rs: 0, imm: 1, text: "addi $t0, $zero, 1" },
  { op: "BEQ", rs: 0, rt: 0, targetAddress: at(3), text: "beq $zero, $zero, L" },
  { op: "ADDI", rt: 9, rs: 0, imm: 2, text: "addi $t1, $zero, 2" },
]);

function recordingPredictor() {
  const calls = [];
  let cycle = 0;
  return {
    calls,
    tick() { cycle++; },
    predict(pc) { calls.push({ cycle, call: "predict", pc }); return false; },
    update(pc, taken) { calls.push({ cycle, call: "update", pc, taken }); },
    squash() { calls.push({ cycle, call: "squash" }); },
    getState() { return { type: "alwaysNotTaken" }; },
  };
}

function runStepByStep(program, predictor) {
  const pipeline = createPipeline({ program, predictor, config: { forwarding: true, branchResolution: "EX" } });
  const snapshots = [];
  while (!pipeline.isDone()) {
    predictor.tick();
    snapshots.push(pipeline.step());
  }
  return snapshots;
}

const flushCycles = (snapshots) => snapshots.filter((s) => s.flush).map((s) => s.cycle);
const squashCycles = (calls) => calls.filter((c) => c.call === "squash").map((c) => c.cycle);

test("squash is called in the cycle a jr flushes a predicted branch", () => {
  const p = recordingPredictor();
  const snapshots = runStepByStep(jrSkipsOne, p);
  const flushes = flushCycles(snapshots);
  assert.equal(flushes.length, 1);
  assert.deepEqual(squashCycles(p.calls), flushes);
  const flushCycle = flushes[0];
  const wrongPath = p.calls.find((c) => c.call === "predict" && c.pc === at(4));
  assert.equal(wrongPath.cycle, flushCycle);
  const order = p.calls.filter((c) => c.cycle === flushCycle).map((c) => c.call);
  assert.deepEqual(order, ["predict", "squash"]);
  assert.equal(p.calls.filter((c) => c.call === "predict" && c.pc === at(4)).length, 2);
});

test("squash comes after update when a mispredicted branch flushes", () => {
  const p = recordingPredictor();
  const snapshots = runStepByStep(mispredict, p);
  const flushes = flushCycles(snapshots);
  assert.equal(flushes.length, 1);
  assert.deepEqual(squashCycles(p.calls), flushes);
  const order = p.calls.filter((c) => c.cycle === flushes[0]).map((c) => c.call);
  assert.deepEqual(order.slice(-2), ["update", "squash"]);
});

test("squash is not called when nothing is flushed", () => {
  const p = recordingPredictor();
  const snapshots = runStepByStep(noFlush, p);
  assert.deepEqual(flushCycles(snapshots), []);
  assert.deepEqual(squashCycles(p.calls), []);
  assert.ok(p.calls.some((c) => c.call === "update"));
});

test("a predictor without squash still runs", () => {
  const { squash, ...rest } = recordingPredictor();
  const result = createPipeline({ program: jrSkipsOne, predictor: rest, config: { forwarding: true } }).run();
  assert.equal(result.final.registers.$t1, 7);
  assert.equal(result.final.registers.$t0, 0);
});
