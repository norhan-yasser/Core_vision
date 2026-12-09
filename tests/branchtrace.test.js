import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipeline } from "../src/pipeline/index.js";
import { buildBranchTrace, validateTrace, compareTraces, replayOnPredictor } from "../src/trace/index.js";
import { SAMPLES, getSample } from "../src/samples/index.js";
import { execute } from "../src/exec/index.js";
import { assemble } from "../src/parser/index.js";
import { createPredictor, runOnTrace } from "../src/predictors/index.js";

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

test("nested loop has 10 branches, same as final.branches", () => {
  assert.equal(trace.length, 10);
  assert.equal(trace.length, final.branches);
});

test("actual outcomes come in execution order (taken / not taken)", () => {
  const T = true, N = false;
  assert.deepEqual(trace.map((t) => t.taken), [T, T, T, N, T, T, T, T, N, N]);
});

test("n counts from 1 and pc follows execution order", () => {
  assert.deepEqual(trace.map((t) => t.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(trace[0].pc, at(5));
  assert.equal(trace[4].pc, at(7));
});

test("target and nextPc are correct", () => {
  assert.equal(trace[0].target, at(4));
  assert.equal(trace[0].nextPc, at(4));
  assert.equal(trace[3].nextPc, at(5) + 4);
  assert.equal(trace[9].nextPc, at(7) + 4);
});

test("validateTrace returns true", () => {
  assert.equal(validateTrace(trace, final), true);
});

test("every loop branch is marked backward", () => {
  assert.ok(trace.every((t) => t.backward === true));
});

test("each entry has the execute().trace fields, then op, cycle, nextPc and backward", () => {
  assert.deepEqual(Object.keys(trace[0]), ["n", "pc", "text", "target", "taken", "op", "cycle", "nextPc", "backward"]);
  assert.equal(trace[0].op, "BNE");
  assert.equal(trace[0].opcode, undefined);
  assert.equal(trace[0].seq, undefined);
  assert.equal(trace[0].targetAddress, undefined);
});

for (const sample of SAMPLES) {
  test(`pipeline trace matches execute().trace for ${sample.id}`, () => {
    const prog = assemble(sample.source);
    const r = createPipeline({ program: prog, predictor: createPredictor("twoBit", {}), config: { forwarding: true } }).run(10000);
    const pipelineTrace = buildBranchTrace(r.snapshots, prog);
    const reference = execute(prog).trace;
    assert.deepEqual(compareTraces(pipelineTrace, reference), { match: true });
    assert.equal(validateTrace(pipelineTrace, r.final, reference), true);
  });
}

test("runOnTrace on this trace gives btfnt 70% on the nested loop", () => {
  const prog = assemble(SAMPLES.find((s) => s.id === "nested-loop").source);
  const r = createPipeline({ program: prog, predictor: null, config: { forwarding: true } }).run(10000);
  const t = buildBranchTrace(r.snapshots, prog);
  assert.equal(runOnTrace(createPredictor("btfnt", {}), t).accuracy, 70);
  assert.equal(replayOnPredictor(t, createPredictor("btfnt", {})).accuracy, 70);
});

test("compareTraces reports the first mismatch with n, expected and actual", () => {
  const reference = execute(program).trace;
  const changed = trace.map((t) => ({ ...t }));
  changed[3].taken = !changed[3].taken;
  assert.deepEqual(compareTraces(changed, reference), {
    match: false,
    firstMismatch: {
      n: 4,
      expected: { pc: at(5), taken: false, target: at(4) },
      actual: { pc: at(5), taken: true, target: at(4) },
    },
  });
  assert.equal(validateTrace(trace, final, reference), true);
  assert.equal(validateTrace(changed.map((t) => ({ ...t, nextPc: t.taken ? t.target : t.pc + 4 })), final, reference), false);
});

test("compareTraces reports the first missing branch when lengths differ", () => {
  const reference = execute(program).trace;
  const result = compareTraces(trace.slice(0, 7), reference);
  assert.equal(result.match, false);
  assert.equal(result.firstMismatch.n, 8);
  assert.equal(result.firstMismatch.actual, null);
  assert.deepEqual(result.firstMismatch.expected, { pc: at(5), taken: true, target: at(4) });
});

test("a different program throws a clear TRACE_ERROR instead of a TypeError", () => {
  const other = { instructions: program.instructions.slice(0, 3), data: [] };
  assert.throws(() => buildBranchTrace(snapshots, other), /TRACE_ERROR: no instruction at pc 0x00400014/);
});

test("nested loop on the real modules gives TTTNTTTTNN", () => {
  const program = assemble(getSample("nested-loop").source);
  const pattern = execute(program).trace.map((b) => (b.taken ? "T" : "N")).join("");
  assert.equal(pattern, "TTTNTTTTNN");
});