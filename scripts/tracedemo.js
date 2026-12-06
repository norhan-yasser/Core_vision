import { createPipeline } from "../src/pipeline/index.js";
import { buildBranchTrace, validateTrace, compareTraces } from "../src/trace/branchTrace.js";
import { execute } from "../src/fakes/index.js";

const BASE = 0x00400000;
const at = (i) => BASE + 4 * i;
const R = { zero: 0, t0: 8, t1: 9, t2: 10, t3: 11, s0: 16 };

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

console.table(trace.map((t) => ({
  n: t.n,
  cycle: t.cycle,
  pc: "0x" + t.pc.toString(16),
  text: t.text,
  taken: t.taken,
  target: "0x" + t.target.toString(16),
  nextPc: "0x" + t.nextPc.toString(16),
})));
const reference = execute(program).trace;
console.log("valid:", validateTrace(trace, final, reference));
console.log("compare with execute().trace:", compareTraces(trace, reference));