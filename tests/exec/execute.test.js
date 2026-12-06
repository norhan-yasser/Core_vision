import { test } from "node:test";
import assert from "node:assert/strict";
import { executeInstruction } from "../../src/exec/execute.js";

test("executeInstruction: ADDI sign-extends vs ORI/ANDI zero-extend", () => {
  const addi = executeInstruction({ op: "ADDI", imm: -1 }, 0, 0);
  assert.equal(addi.aluResult, -1);

  const addiHex = executeInstruction({ op: "ADDI", imm: 0xffff }, 0, 0);
  assert.equal(addiHex.aluResult, -1);

  const ori = executeInstruction({ op: "ORI", imm: 0xffff }, 0, 0);
  assert.equal(ori.aluResult, 65535);

  const andi = executeInstruction({ op: "ANDI", imm: 0x00ff }, 0x12345678, 0);
  assert.equal(andi.aluResult, 0x78);
});

test("executeInstruction: supports both (instr, valA, valB) and (instr, operandsObj) and opcode alias", () => {
  const r1 = executeInstruction({ op: "ADD" }, 12, 30);
  const r2 = executeInstruction({ opcode: "ADD" }, { rs: 12, rt: 30 });
  assert.equal(r1.aluResult, 42);
  assert.equal(r2.aluResult, 42);
});

test("executeInstruction: LW and SW compute memAddress and writeData purely", () => {
  const lw = executeInstruction({ op: "LW", imm: 8 }, 0x10010000, 0);
  assert.equal(lw.memAddress, 0x10010008);

  const sw = executeInstruction({ op: "SW", imm: -4 }, 0x10010008, 77);
  assert.equal(sw.memAddress, 0x10010004);
  assert.equal(sw.writeData, 77);
});

test("executeInstruction: BEQ, BNE, J, JAL, JR, NOP", () => {
  const beqTaken = executeInstruction({ op: "BEQ", targetAddress: 0x00400020 }, 5, 5);
  assert.equal(beqTaken.branchTaken, true);
  assert.equal(beqTaken.branchTarget, 0x00400020);

  const bneNotTaken = executeInstruction({ op: "BNE", targetAddress: 0x00400020 }, 5, 5);
  assert.equal(bneNotTaken.branchTaken, false);

  const jal = executeInstruction({ op: "JAL", pc: 0x00400008, targetAddress: 0x00400040 }, 0, 0);
  assert.equal(jal.aluResult, 0x0040000c);
  assert.equal(jal.branchTaken, true);
  assert.equal(jal.branchTarget, 0x00400040);

  const jr = executeInstruction({ op: "JR" }, 0x0040000c, 0);
  assert.equal(jr.branchTaken, true);
  assert.equal(jr.branchTarget, 0x0040000c);

  const nop = executeInstruction({ op: "NOP" }, 99, 88);
  assert.deepEqual(nop, {
    aluResult: 0,
    branchTaken: false,
    branchTarget: null,
    memAddress: null,
    writeData: null,
  });
});
