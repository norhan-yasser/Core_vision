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
const addi = (rt, rs, imm, text) => ({ op: "ADDI", rt, rs, imm, text });
const run = (list, predictor, config) =>
  createPipeline({ program: makeProgram(list), predictor, config }).run();

test("distance 1: value forwarded from EX/MEM", () => {
  const { final, snapshots } = run([
    addi(T.t0, 0, 5, "addi $t0, $zero, 5"),
    addi(T.t1, T.t0, 1, "addi $t1, $t0, 1"),
  ]);
  assert.equal(final.registers["$t1"], 6);
  assert.ok(snapshots.some((s) => s.forwarding.A === "EX_MEM"));
});

test("distance 2: value forwarded from MEM/WB", () => {
  const { final, snapshots } = run([
    addi(T.t0, 0, 5, "addi $t0, $zero, 5"),
    NOP,
    addi(T.t1, T.t0, 1, "addi $t1, $t0, 1"),
  ]);
  assert.equal(final.registers["$t1"], 6);
  assert.ok(snapshots.some((s) => s.forwarding.A === "MEM_WB"));
});

test("distance 3: no forwarding needed (write first, read second)", () => {
  const { final, snapshots } = run([
    addi(T.t0, 0, 5, "addi $t0, $zero, 5"),
    NOP,
    NOP,
    addi(T.t1, T.t0, 1, "addi $t1, $t0, 1"),
  ]);
  assert.equal(final.registers["$t1"], 6);
  assert.ok(snapshots.every((s) => s.forwarding.A === "NONE" && s.forwarding.B === "NONE"));
});

test("both operands forwarded from different stages", () => {
  const { final, snapshots } = run([
    addi(T.t0, 0, 5, "addi $t0, $zero, 5"),
    addi(T.t1, 0, 7, "addi $t1, $zero, 7"),
    { op: "ADD", rd: T.t2, rs: T.t0, rt: T.t1, text: "add $t2, $t0, $t1" },
  ]);
  assert.equal(final.registers["$t2"], 12);
  assert.ok(snapshots.some((s) => s.forwarding.A === "MEM_WB" && s.forwarding.B === "EX_MEM"));
});

test("EX/MEM has priority over MEM/WB (newest value wins)", () => {
  const { final } = run([
    addi(T.t0, 0, 1, "addi $t0, $zero, 1"),
    addi(T.t0, 0, 2, "addi $t0, $zero, 2"),
    addi(T.t1, T.t0, 0, "addi $t1, $t0, 0"),
  ]);
  assert.equal(final.registers["$t1"], 2);
});

test("$zero is never forwarded", () => {
  const { final, snapshots } = run([
    addi(0, 0, 5, "addi $zero, $zero, 5"),
    addi(T.t0, 0, 1, "addi $t0, $zero, 1"),
  ]);
  assert.equal(final.registers["$t0"], 1);
  assert.ok(snapshots.every((s) => s.forwarding.A === "NONE"));
});

test("addi does not forward into its unused rt", () => {
  const { snapshots } = run([
    addi(T.t0, 0, 5, "addi $t0, $zero, 5"),
    addi(T.t0, T.t1, 1, "addi $t0, $t1, 1"),
  ]);
  assert.ok(snapshots.every((s) => s.forwarding.B === "NONE"));
});

const nested = [
  addi(T.t2, 0, 0, "addi $t2, $zero, 0"),
  addi(T.t3, 0, 2, "addi $t3, $zero, 2"),
  addi(T.t0, 0, 0, "addi $t0, $zero, 0"),
  addi(T.t1, 0, 4, "addi $t1, $zero, 4"),
  addi(T.t0, T.t0, 1, "addi $t0, $t0, 1"),
  { op: "BNE", rs: T.t0, rt: T.t1, targetAddress: at(4), text: "bne $t0, $t1, INNER" },
  addi(T.t2, T.t2, 1, "addi $t2, $t2, 1"),
  { op: "BNE", rs: T.t2, rt: T.t3, targetAddress: at(2), text: "bne $t2, $t3, OUTER" },
];

test("nested loop (no nops) is correct with Always Taken; last miss is free", () => {
  const { final } = run(nested, new AlwaysTaken());
  assert.equal(final.registers["$t0"], 4);
  assert.equal(final.registers["$t2"], 2);
  assert.equal(final.branches, 10);
  assert.equal(final.mispredictions, 3);
  assert.equal(final.retired, 26);
  assert.equal(final.cycles, 26 + 4 + 2 * 2);
});

test("nested loop (no nops) is correct with Always Not Taken", () => {
  const { final } = run(nested, new AlwaysNotTaken());
  assert.equal(final.registers["$t0"], 4);
  assert.equal(final.registers["$t2"], 2);
  assert.equal(final.mispredictions, 7);
  assert.equal(final.cycles, 26 + 4 + 2 * 7);
});

test("forwarding off: no forwarding is reported", () => {
  const { snapshots } = run([
    addi(T.t0, 0, 5, "addi $t0, $zero, 5"),
    addi(T.t1, T.t0, 1, "addi $t1, $t0, 1"),
  ], null, { forwarding: false });
  assert.ok(snapshots.every((s) => s.forwarding.A === "NONE"));
});
