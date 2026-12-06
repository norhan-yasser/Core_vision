import { test } from "node:test";
import assert from "node:assert/strict";
import { RegisterFile, REG_NAMES, MARS_DEFAULT_GP, MARS_DEFAULT_SP } from "../../src/exec/registerFile.js";

test("RegisterFile: $zero always remains 0 even after writes", () => {
  const rf = new RegisterFile();
  rf.write(0, 12345);
  rf.write("$zero", -99);
  assert.equal(rf.read(0), 0);
  assert.equal(rf.read("$zero"), 0);
  assert.deepEqual(rf.changed(), []);
});

test("RegisterFile: read and write by index and name", () => {
  const rf = new RegisterFile();
  rf.write(8, 42);
  assert.equal(rf.read(8), 42);
  assert.equal(rf.read("$t0"), 42);

  rf.write("$s0", -100);
  assert.equal(rf.read(16), -100);
  assert.equal(rf.read("$s0"), -100);
});

test("RegisterFile: 32-bit signed wrap-around", () => {
  const rf = new RegisterFile();
  rf.write(8, 0x7fffffff + 1);
  assert.equal(rf.read(8), -2147483648);

  rf.write(9, 0xffffffff);
  assert.equal(rf.read(9), -1);
});

test("RegisterFile: snapshot contains all 32 named registers", () => {
  const rf = new RegisterFile();
  rf.write(8, 7);
  const snap = rf.snapshot();
  assert.equal(Object.keys(snap).length, 32);
  for (const name of REG_NAMES) {
    assert.ok(name in snap);
  }
  assert.equal(snap.$t0, 7);
  assert.equal(snap.$zero, 0);
});

test("RegisterFile: changed-register tracking and clearChanges", () => {
  const rf = new RegisterFile();
  rf.write(8, 1);
  rf.write(9, 2);
  rf.write(0, 999); // ignored
  assert.deepEqual(rf.changed(), ["$t0", "$t1"]);

  rf.clearChanges();
  assert.deepEqual(rf.changed(), []);
});

test("RegisterFile: initialRegisters and optional MARS defaults", () => {
  const rf = new RegisterFile({
    marsDefaults: true,
    initialRegisters: { 16: 0x10010000, $t0: 5, 0: 999 },
  });
  assert.equal(rf.read("$gp"), MARS_DEFAULT_GP);
  assert.equal(rf.read("$sp"), MARS_DEFAULT_SP);
  assert.equal(rf.read("$s0"), 0x10010000);
  assert.equal(rf.read("$t0"), 5);
  assert.equal(rf.read("$zero"), 0);
});

test("RegisterFile: rejects out-of-range or unknown registers", () => {
  const rf = new RegisterFile();
  assert.throws(() => rf.read(32), /RUNTIME_ERROR/);
  assert.throws(() => rf.write(-1, 1), /RUNTIME_ERROR/);
  assert.throws(() => rf.read("$t12"), /RUNTIME_ERROR/);
});
