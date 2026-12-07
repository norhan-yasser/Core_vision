import { test } from "node:test";
import assert from "node:assert/strict";
import { execute, runReference } from "../../src/exec/referenceSim.js";

const BASE = 0x00400000;
const at = (i) => BASE + 4 * i;
const R = { zero: 0, t0: 8, t1: 9, t2: 10, t3: 11, s0: 16, ra: 31 };

function build(rows) {
  return rows.map((r, i) => ({
    index: i,
    pc: at(i),
    line: r.line ?? i + 1,
    source: r.source ?? r.text,
    text: r.text,
    op: r.op,
    rs: r.rs ?? null,
    rt: r.rt ?? null,
    rd: r.rd ?? null,
    imm: r.imm ?? null,
    targetAddress: r.target ?? null,
    fromPseudo: r.fromPseudo ?? false,
  }));
}

test("ReferenceSim: nested-loop sample matches repo contract exactly", () => {
  const nestedProgram = {
    instructions: build([
      { text: "addi $t2, $zero, 0", op: "ADDI", rt: R.t2, rs: 0, imm: 0 },
      { text: "addi $t3, $zero, 2", op: "ADDI", rt: R.t3, rs: 0, imm: 2 },
      { text: "addi $t0, $zero, 0", op: "ADDI", rt: R.t0, rs: 0, imm: 0 },
      { text: "addi $t1, $zero, 4", op: "ADDI", rt: R.t1, rs: 0, imm: 4 },
      { text: "addi $t0, $t0, 1", op: "ADDI", rt: R.t0, rs: R.t0, imm: 1 },
      { text: "bne $t0, $t1, INNER", op: "BNE", rs: R.t0, rt: R.t1, target: at(4) },
      { text: "addi $t2, $t2, 1", op: "ADDI", rt: R.t2, rs: R.t2, imm: 1 },
      { text: "bne $t2, $t3, OUTER", op: "BNE", rs: R.t2, rt: R.t3, target: at(2) },
    ]),
    data: [],
  };

  const res = execute(nestedProgram);
  assert.equal(res.instructionsExecuted, 26);
  assert.equal(res.steps.length, 26);
  assert.deepEqual(
    res.trace.map((t) => t.taken),
    [true, true, true, false, true, true, true, true, false, false]
  );
  assert.equal(res.finalRegisters.$t0, 4);
  assert.equal(res.finalRegisters.$t1, 4);
  assert.equal(res.finalRegisters.$t2, 2);
  assert.equal(res.finalRegisters.$t3, 2);
  assert.equal(res.error, null);
});

test("ReferenceSim: load-use memory program matches repo expected memory", () => {
  const loadUseProgram = {
    instructions: build([
      { text: "lui $s0, 0x1001", op: "LUI", rt: R.s0, imm: 0x1001 },
      { text: "lw $t0, 0($s0)", op: "LW", rt: R.t0, rs: R.s0, imm: 0 },
      { text: "add $t1, $t0, $t0", op: "ADD", rd: R.t1, rs: R.t0, rt: R.t0 },
      { text: "sub $t2, $t1, $t0", op: "SUB", rd: R.t2, rs: R.t1, rt: R.t0 },
      { text: "sw $t2, 4($s0)", op: "SW", rt: R.t2, rs: R.s0, imm: 4 },
    ]),
    data: [{ address: 0x10010000, value: 21, label: "value" }],
  };

  const res = runReference(loadUseProgram);
  assert.equal(res.instructionsExecuted, 5);
  assert.equal(res.finalRegisters.$t0, 21);
  assert.equal(res.finalRegisters.$t1, 42);
  assert.equal(res.finalRegisters.$t2, 21);
  assert.equal(res.finalMemory["0x10010004"], 21);
});

test("ReferenceSim: J, JAL, JR subroutine call and return", () => {
  // 0: addi $t0, $zero, 10
  // 1: jal FUNC (at 3)       -> $ra = at(2)
  // 2: j END (at 5)
  // 3: addi $t0, $t0, 5      (FUNC)
  // 4: jr $ra
  // 5: add $s0, $t0, $zero   (END)
  const prog = {
    instructions: build([
      { text: "addi $t0, $zero, 10", op: "ADDI", rt: R.t0, rs: 0, imm: 10 },
      { text: "jal FUNC", op: "JAL", target: at(3) },
      { text: "j END", op: "J", target: at(5) },
      { text: "addi $t0, $t0, 5", op: "ADDI", rt: R.t0, rs: R.t0, imm: 5 },
      { text: "jr $ra", op: "JR", rs: R.ra },
      { text: "add $s0, $t0, $zero", op: "ADD", rd: R.s0, rs: R.t0, rt: 0 },
    ]),
    data: [],
  };

  const res = execute(prog);
  assert.equal(res.instructionsExecuted, 6);
  assert.equal(res.finalRegisters.$t0, 15);
  assert.equal(res.finalRegisters.$s0, 15);
  assert.equal(res.finalRegisters.$ra, at(2));
});

test("ReferenceSim: detects infinite loop via STEP_LIMIT", () => {
  const infinite = {
    instructions: build([
      { text: "j LOOP", op: "J", target: at(0) },
    ]),
    data: [],
  };

  assert.throws(() => execute(infinite, 50), /STEP_LIMIT: stopped after 50 instructions/);
});
