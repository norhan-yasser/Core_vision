// tests/pipeline.step2.test.js
// تشغيل:  npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipeline } from "../src/pipeline/pipeline.js";

// يبني program بسيط بنفس شكل الـ Parser
function makeProgram(list) {
  return {
    instructions: list.map((ins, i) => ({
      index: i, pc: 0x00400000 + 4 * i, line: i + 1,
      rs: null, rt: null, rd: null, imm: null, targetAddress: null,
      ...ins,
    })),
  };
}
const T = { t0: 8, t1: 9, t2: 10, t3: 11, t4: 12 };

// 5 تعليمات مستقلة (ما حدش محتاج نتيجة التاني)
const independent = makeProgram([
  { op: "ADDI", rt: T.t0, rs: 0, imm: 5, text: "addi $t0, $zero, 5" },
  { op: "ADDI", rt: T.t1, rs: 0, imm: 7, text: "addi $t1, $zero, 7" },
  { op: "ADDI", rt: T.t2, rs: 0, imm: 1, text: "addi $t2, $zero, 1" },
  { op: "ADDI", rt: T.t3, rs: 0, imm: 2, text: "addi $t3, $zero, 2" },
  { op: "ADDI", rt: T.t4, rs: 0, imm: 3, text: "addi $t4, $zero, 3" },
]);

test("5 independent instructions take 5 + 4 = 9 cycles", () => {
  const { final } = createPipeline({ program: independent }).run();
  assert.equal(final.cycles, 9);
  assert.equal(final.retired, 5);
  assert.equal(final.fetched, 5);
});

test("final register values are correct", () => {
  const { final } = createPipeline({ program: independent }).run();
  assert.equal(final.registers["$t0"], 5);
  assert.equal(final.registers["$t1"], 7);
  assert.equal(final.registers["$t2"], 1);
  assert.equal(final.registers["$t3"], 2);
  assert.equal(final.registers["$t4"], 3);
});

test("cycle 5: pipeline is full, one instruction per stage", () => {
  const { snapshots } = createPipeline({ program: independent }).run();
  const s = snapshots[4];                     // cycle 5
  assert.equal(s.cycle, 5);
  assert.equal(s.stages.IF.index, 4);
  assert.equal(s.stages.ID.index, 3);
  assert.equal(s.stages.EX.index, 2);
  assert.equal(s.stages.MEM.index, 1);
  assert.equal(s.stages.WB.index, 0);
  assert.equal(s.retired, 1);
});

test("cycle 1: only IF has an instruction", () => {
  const { snapshots } = createPipeline({ program: independent }).run();
  const s = snapshots[0];
  assert.equal(s.stages.IF.index, 0);
  assert.equal(s.stages.ID, null);
  assert.equal(s.stages.WB, null);
});

test("a register changes only when its instruction reaches WB", () => {
  const { snapshots } = createPipeline({ program: independent }).run();
  assert.equal(snapshots[3].registers["$t0"], 0);   // cycle 4: addi $t0 in MEM
  assert.equal(snapshots[4].registers["$t0"], 5);   // cycle 5: addi $t0 in WB
  assert.deepEqual(snapshots[4].changedRegisters, ["$t0"]);
});

test("$zero is never written", () => {
  const p = makeProgram([{ op: "ADDI", rt: 0, rs: 0, imm: 9, text: "addi $zero, $zero, 9" }]);
  const { final } = createPipeline({ program: p }).run();
  assert.equal(final.registers["$zero"], 0);
});

test("empty program takes 0 cycles", () => {
  const { final } = createPipeline({ program: makeProgram([]) }).run();
  assert.equal(final.cycles, 0);
});
