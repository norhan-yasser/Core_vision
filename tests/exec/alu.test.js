import { test } from "node:test";
import assert from "node:assert/strict";
import { alu, signExt16, zeroExt16 } from "../../src/exec/alu.js";

test("ALU: ADD and 32-bit signed overflow wrap-around", () => {
  assert.deepEqual(alu("ADD", 10, 25), { result: 35, zero: false });
  assert.deepEqual(alu("ADD", 0x7fffffff, 1), { result: -2147483648, zero: false });
  assert.deepEqual(alu("ADDU", -5, 5), { result: 0, zero: true });
});

test("ALU: SUB and zero flag", () => {
  assert.deepEqual(alu("SUB", 5, 5), { result: 0, zero: true });
  assert.deepEqual(alu("SUB", 3, 10), { result: -7, zero: false });
  assert.deepEqual(alu("SUBU", 10, 4), { result: 6, zero: false });
});

test("ALU: bitwise AND, OR, XOR, NOR", () => {
  assert.deepEqual(alu("AND", 0b1100, 0b1010), { result: 0b1000, zero: false });
  assert.deepEqual(alu("OR", 0b1100, 0b1010), { result: 0b1110, zero: false });
  assert.deepEqual(alu("XOR", 0b1100, 0b1010), { result: 0b0110, zero: false });
  assert.deepEqual(alu("NOR", 0, 0), { result: -1, zero: false });
  assert.deepEqual(alu("NOR", -1, 0), { result: 0, zero: true });
});

test("ALU: shifts SLL, SRL, SRA and LUI", () => {
  assert.deepEqual(alu("SLL", 0, 1, 4), { result: 16, zero: false });
  assert.deepEqual(alu("SRL", 0, -1, 1), { result: 0x7fffffff, zero: false });
  assert.deepEqual(alu("SRA", 0, -8, 1), { result: -4, zero: false });
  assert.deepEqual(alu("LUI", 0, 0x1001), { result: 0x10010000, zero: false });
});

test("ALU: SLT and SLTU", () => {
  assert.deepEqual(alu("SLT", -1, 1), { result: 1, zero: false });
  assert.deepEqual(alu("SLTU", -1, 1), { result: 0, zero: true });
});

test("Immediate extension: signExt16 vs zeroExt16", () => {
  assert.equal(signExt16(0xffff), -1);
  assert.equal(signExt16(-1), -1);
  assert.equal(signExt16(0x7fff), 32767);
  assert.equal(zeroExt16(0xffff), 65535);
  assert.equal(zeroExt16(-1), 65535);
});
