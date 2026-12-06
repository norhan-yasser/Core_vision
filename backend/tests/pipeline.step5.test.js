import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipeline } from "../src/pipeline/pipeline.js";
import { AlwaysTaken, AlwaysNotTaken } from "../src/pipeline/_stubs.js";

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
const R = { t0: 8, t1: 9, t2: 10, t3: 11, s0: 16, ra: 31 };
const NOP = { op: "NOP", text: "nop" };
const addi = (rt, rs, imm, text) => ({ op: "ADDI", rt, rs, imm, text });
const run = (list, opts = {}) =>
  createPipeline({ program: makeProgram(list, opts.data), predictor: opts.predictor, config: opts.config }).run();

test("j skips instructions with no penalty", () => {
  const { final } = run([
    addi(R.t0, 0, 1, "addi $t0, $zero, 1"),
    { op: "J", targetAddress: at(3), text: "j END" },
    addi(R.t0, 0, 99, "addi $t0, $zero, 99"),
    addi(R.t1, 0, 2, "addi $t1, $zero, 2"),
  ]);
  assert.equal(final.registers["$t0"], 1);
  assert.equal(final.registers["$t1"], 2);
  assert.equal(final.retired, 3);
  assert.equal(final.cycles, 3 + 4);
  assert.equal(final.flushed, 0);
});

const call = [
  { op: "JAL", targetAddress: at(3), text: "jal FUNC" },
  addi(R.t1, 0, 5, "addi $t1, $zero, 5"),
  { op: "J", targetAddress: at(5), text: "j END" },
  addi(R.t0, 0, 7, "addi $t0, $zero, 7"),
  { op: "JR", rs: R.ra, text: "jr $ra" },
  NOP,
];

test("jal saves the return address and jr returns to it", () => {
  const { final } = run(call);
  assert.equal(final.registers["$ra"], at(1));
  assert.equal(final.registers["$t0"], 7);
  assert.equal(final.registers["$t1"], 5);
  assert.equal(final.retired, 6);
});

test("jr is resolved in EX and costs 2 cycles", () => {
  const { final, snapshots } = run(call);
  assert.equal(final.cycles, 6 + 4 + 2);
  assert.ok(snapshots.some((s) => s.flush));
  assert.ok(snapshots.some((s) => s.events.some((e) => e.startsWith("jr $ra resolved"))));
});

test("jr gets $ra by forwarding", () => {
  const { snapshots } = run(call);
  const s = snapshots.find((x) => x.stages.EX && x.stages.EX.text === "jr $ra");
  assert.notEqual(s.forwarding.A, "NONE");
});

test("forwarding off, distance 1: 2 stalls and correct result", () => {
  const { final } = run([
    addi(R.t0, 0, 5, "addi $t0, $zero, 5"),
    addi(R.t1, R.t0, 1, "addi $t1, $t0, 1"),
  ], { config: { forwarding: false } });
  assert.equal(final.registers["$t1"], 6);
  assert.equal(final.stallCycles, 2);
  assert.equal(final.cycles, 2 + 4 + 2);
});

test("forwarding off, distance 2: 1 stall", () => {
  const { final } = run([
    addi(R.t0, 0, 5, "addi $t0, $zero, 5"),
    NOP,
    addi(R.t1, R.t0, 1, "addi $t1, $t0, 1"),
  ], { config: { forwarding: false } });
  assert.equal(final.registers["$t1"], 6);
  assert.equal(final.stallCycles, 1);
});

test("forwarding off, load-use: 2 stalls", () => {
  const { final } = run([
    { op: "LUI", rt: R.s0, imm: 0x1001, text: "lui $s0, 0x1001" },
    NOP,
    NOP,
    { op: "LW", rt: R.t0, rs: R.s0, imm: 0, text: "lw $t0, 0($s0)" },
    addi(R.t1, R.t0, 1, "addi $t1, $t0, 1"),
  ], { data: [{ address: DATA, value: 41 }], config: { forwarding: false } });
  assert.equal(final.registers["$t1"], 42);
  assert.equal(final.stallCycles, 2);
});

const nested = [
  addi(R.t2, 0, 0, "addi $t2, $zero, 0"),
  addi(R.t3, 0, 2, "addi $t3, $zero, 2"),
  addi(R.t0, 0, 0, "addi $t0, $zero, 0"),
  addi(R.t1, 0, 4, "addi $t1, $zero, 4"),
  addi(R.t0, R.t0, 1, "addi $t0, $t0, 1"),
  { op: "BNE", rs: R.t0, rt: R.t1, targetAddress: at(4), text: "bne $t0, $t1, INNER" },
  addi(R.t2, R.t2, 1, "addi $t2, $t2, 1"),
  { op: "BNE", rs: R.t2, rt: R.t3, targetAddress: at(2), text: "bne $t2, $t3, OUTER" },
];

test("nested loop: same result with forwarding on and off, more cycles when off", () => {
  for (const P of [AlwaysTaken, AlwaysNotTaken]) {
    const on = run(nested, { predictor: new P() }).final;
    const off = run(nested, { predictor: new P(), config: { forwarding: false } }).final;
    assert.deepEqual(off.registers, on.registers);
    assert.equal(on.stallCycles, 0);
    assert.ok(off.stallCycles > 0);
    assert.ok(off.cycles > on.cycles);
  }
});
