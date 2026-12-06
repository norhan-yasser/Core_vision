import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipeline } from "../src/pipeline/pipeline.js";
import { AlwaysNotTaken } from "../src/pipeline/_stubs.js";

const BASE = 0x00400000;
const DATA = 0x10010000;
const at = (i) => BASE + 4 * i;

function makeProgram(list, data = []) {
  return {
    instructions: list.map((ins, i) => ({
      index: i, pc: at(i), line: i + 1,
      rs: null, rt: null, rd: null, imm: null, targetAddress: null,
      ...ins,
    })),
    data,
  };
}
const R = { t0: 8, t1: 9, t2: 10, s0: 16 };
const NOP = { op: "NOP", text: "nop" };
const LUI = { op: "LUI", rt: R.s0, imm: 0x1001, text: "lui $s0, 0x1001" };
const lw = (rt, off, text) => ({ op: "LW", rt, rs: R.s0, imm: off, text });
const sw = (rt, off, text) => ({ op: "SW", rt, rs: R.s0, imm: off, text });
const addi = (rt, rs, imm, text) => ({ op: "ADDI", rt, rs, imm, text });
const run = (list, data, predictor) =>
  createPipeline({ program: makeProgram(list, data), predictor }).run();

test("lw reads the value from data memory", () => {
  const { final } = run([LUI, lw(R.t0, 0, "lw $t0, 0($s0)")], [{ address: DATA, value: 42 }]);
  assert.equal(final.registers["$t0"], 42);
});

test("load-use: one stall, then the loaded value is forwarded", () => {
  const { final, snapshots } = run([
    LUI,
    lw(R.t0, 0, "lw $t0, 0($s0)"),
    { op: "ADD", rd: R.t1, rs: R.t0, rt: R.t0, text: "add $t1, $t0, $t0" },
  ], [{ address: DATA, value: 42 }]);
  assert.equal(final.registers["$t1"], 84);
  assert.equal(final.stallCycles, 1);
  assert.equal(final.cycles, 3 + 4 + 1);
  const s = snapshots.find((x) => x.stall);
  assert.equal(s.stages.ID.text, "add $t1, $t0, $t0");
  assert.equal(s.stages.EX.text, "lw $t0, 0($s0)");
  assert.ok(snapshots.some((x) => x.forwarding.A === "MEM_WB" && x.forwarding.B === "MEM_WB"));
});

test("lw then an unrelated instruction then the use: no stall", () => {
  const { final } = run([
    LUI,
    lw(R.t0, 0, "lw $t0, 0($s0)"),
    NOP,
    addi(R.t1, R.t0, 1, "addi $t1, $t0, 1"),
  ], [{ address: DATA, value: 42 }]);
  assert.equal(final.registers["$t1"], 43);
  assert.equal(final.stallCycles, 0);
});

test("lw followed by a non-dependent instruction: no stall", () => {
  const { final } = run([
    LUI,
    lw(R.t0, 0, "lw $t0, 0($s0)"),
    addi(R.t1, 0, 5, "addi $t1, $zero, 5"),
  ], [{ address: DATA, value: 42 }]);
  assert.equal(final.stallCycles, 0);
});

test("sw writes memory (with forwarded data) and lw reads it back", () => {
  const { final, snapshots } = run([
    LUI,
    addi(R.t0, 0, 7, "addi $t0, $zero, 7"),
    sw(R.t0, 4, "sw $t0, 4($s0)"),
    lw(R.t1, 4, "lw $t1, 4($s0)"),
  ]);
  assert.equal(final.memory["0x10010004"], 7);
  assert.equal(final.registers["$t1"], 7);
  assert.ok(snapshots.some((s) => s.memoryAccess && s.memoryAccess.type === "write" && s.memoryAccess.value === 7));
});

test("a flushed sw never writes memory", () => {
  const { final } = run([
    LUI,
    addi(R.t1, 0, 99, "addi $t1, $zero, 99"),
    { op: "BEQ", rs: 0, rt: 0, targetAddress: at(4), text: "beq $zero, $zero, END" },
    sw(R.t1, 0, "sw $t1, 0($s0)"),
    NOP,
  ], [], new AlwaysNotTaken());
  assert.equal(final.mispredictions, 1);
  assert.equal(final.memory["0x10010000"], undefined);
});

test("unaligned lw throws a runtime error", () => {
  assert.throws(
    () => run([LUI, lw(R.t0, 2, "lw $t0, 2($s0)")]),
    /RUNTIME_ERROR/,
  );
});
