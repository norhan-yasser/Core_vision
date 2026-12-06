import { test } from "node:test";
import assert from "node:assert/strict";
import { Memory } from "../../src/exec/memory.js";

test("Memory: initial .data loading and missing address defaults to 0", () => {
  const mem = new Memory([
    { address: 0x10010000, value: 10, label: "array" },
    { address: 0x10010004, value: 20 },
  ]);
  assert.equal(mem.loadWord(0x10010000), 10);
  assert.equal(mem.loadWord(0x10010004), 20);
  assert.equal(mem.loadWord(0x10010008), 0);
});

test("Memory: storeWord, loadWord, snapshot, and lastAccess", () => {
  const mem = new Memory([{ address: 0x10010000, value: 10 }]);
  mem.storeWord(0x10010004, 99);
  assert.deepEqual(mem.lastAccess, { type: "write", address: 0x10010004, value: 99 });

  const val = mem.loadWord(0x10010004);
  assert.equal(val, 99);
  assert.deepEqual(mem.lastAccess, { type: "read", address: 0x10010004, value: 99 });

  assert.deepEqual(mem.snapshot(), {
    "0x10010000": 10,
    "0x10010004": 99,
  });
});

test("Memory: throws RUNTIME_ERROR on unaligned load or store", () => {
  const mem = new Memory();
  assert.throws(() => mem.loadWord(0x10010002), /RUNTIME_ERROR: unaligned address/);
  assert.throws(() => mem.storeWord(0x10010001, 5), /RUNTIME_ERROR: unaligned address/);
});
