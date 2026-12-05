import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipeline } from "../src/pipeline/pipeline.js";
import { buildBranchTrace, validateTrace } from "../src/trace/branchTrace.js";

const BASE = 0x00400000;
const at = (i) => BASE + 4 * i;
const R = { t0: 8, t1: 9, t2: 10, t3: 11 };

const list = [
  { op: "ADDI", rt: R.t2, rs: 0, imm: 0, text: "li   $t2, 0" },
  { op: "ADDI", rt: R.t3, rs: 0, imm: 2, text: "li   $t3, 2" },
  { op: "ADDI", rt: R.t0, rs: 0, imm: 0, text: "li   $t0, 0" },
  { op: "ADDI", rt: R.t1, rs: 0, imm: 4, text: "li   $t1, 4" },
  { op: "ADDI", rt: R.t0, rs: R.t0, imm: 1, text: "addi $t0, $t0, 1" },
  { op: "BNE", rs: R.t0, rt: R.t1, targetAddress: at(4), text: "bne  $t0, $t1, INNER" },
  { op: "ADDI", rt: R.t2, rs: R.t2, imm: 1, text: "addi $t2, $t2, 1" },
  { op: "BNE", rs: R.t2, rt: R.t3, targetAddress: at(2), text: "bne  $t2, $t3, OUTER" },
];

const program = {
  instructions: list.map((ins, i) => ({
    index: i, pc: at(i), line: i + 1,
    rs: null, rt: null, rd: null, imm: null, targetAddress: null,
    ...ins,
  })),
  data: [],
};

const { snapshots, final } = createPipeline({ program }).run();
const trace = buildBranchTrace(snapshots, program);

test("عدد الـ branches = 10 ويطابق final.branches", () => {
  assert.equal(trace.length, 10);
  assert.equal(trace.length, final.branches);
});

test("ترتيب النتايج الفعلية (taken / not taken)", () => {
  const T = true, N = false;
  assert.deepEqual(trace.map((t) => t.taken), [T, T, T, N, T, T, T, T, N, N]);
});

test("الـ seq متسلسل والـ pc بترتيب التنفيذ", () => {
  assert.deepEqual(trace.map((t) => t.seq), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(trace[0].pc, at(5));
  assert.equal(trace[4].pc, at(7));
});

test("الـ target والـ nextPc صح", () => {
  assert.equal(trace[0].targetAddress, at(4));
  assert.equal(trace[0].nextPc, at(4));
  assert.equal(trace[3].nextPc, at(5) + 4);
  assert.equal(trace[9].nextPc, at(7) + 4);
});

test("validateTrace بترجع true", () => {
  assert.equal(validateTrace(trace, final), true);
});

test("الـ backward branch متعلّم صح", () => {
  assert.ok(trace.every((t) => t.backward === true));
});