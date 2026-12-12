import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPipeline } from "../src/pipeline/pipeline.js";
import { TwoBit } from "./helpers/predictors.js";

const mock = JSON.parse(readFileSync(new URL("../mock/snapshots.json", import.meta.url), "utf8"));

const BASE = 0x00400000;
const at = (i) => BASE + 4 * i;
const R = { t0: 8, t1: 9, t2: 10, t3: 11 };
const addi = (rt, rs, imm) => ({ op: "ADDI", rt, rs, imm });

const ops = [
  addi(R.t2, 0, 0),
  addi(R.t3, 0, 2),
  addi(R.t0, 0, 0),
  addi(R.t1, 0, 4),
  addi(R.t0, R.t0, 1),
  { op: "BNE", rs: R.t0, rt: R.t1, targetAddress: at(4) },
  addi(R.t2, R.t2, 1),
  { op: "BNE", rs: R.t2, rt: R.t3, targetAddress: at(2) },
];

const program = {
  instructions: mock.program.map((p, i) => ({
    rs: null, rt: null, rd: null, imm: null, targetAddress: null,
    ...ops[i], index: p.index, pc: p.pc, line: i + 1, text: p.text,
  })),
};

const { snapshots, final } = createPipeline({ program, predictor: new TwoBit() }).run();
const pick = (regs) => ({ $t0: regs.$t0, $t1: regs.$t1, $t2: regs.$t2, $t3: regs.$t3 });

for (const expected of mock.snapshots) {
  test(`cycle ${expected.cycle} matches mock/snapshots.json`, () => {
    const got = snapshots[expected.cycle - 1];
    assert.equal(got.cycle, expected.cycle);
    assert.equal(got.pc, expected.pc);
    assert.deepEqual(got.stages, expected.stages);
    assert.equal(got.stall, expected.stall);
    assert.deepEqual(got.flush, expected.flush);
    assert.deepEqual(got.forwarding, expected.forwarding);
    assert.deepEqual(got.branchResolved, expected.branchResolved);
    assert.deepEqual(pick(got.registers), expected.registers);
    assert.deepEqual(got.changedRegisters, expected.changedRegisters);
    assert.deepEqual(got.memoryAccess, expected.memoryAccess);
    assert.deepEqual(got.predictorState, expected.predictorState);
    assert.equal(got.retired, expected.retired);
  });
}

const SNAPSHOT_KEYS = [
  "cycle", "pc", "stages", "stall", "flush", "forwarding", "branchResolved",
  "registers", "changedRegisters", "memoryAccess", "predictorState", "retired", "events", "controlSignals",
];

test("every snapshot has exactly the agreed fields", () => {
  for (const s of snapshots) assert.deepEqual(Object.keys(s).sort(), [...SNAPSHOT_KEYS].sort());
});

test("every snapshot has the 5 stages", () => {
  for (const s of snapshots) assert.deepEqual(Object.keys(s.stages), ["IF", "ID", "EX", "MEM", "WB"]);
});

test("final has the agreed fields", () => {
  for (const k of ["registers", "memory", "cycles", "retired", "fetched", "flushed", "stallCycles"]) {
    assert.ok(k in final, `missing ${k}`);
  }
});

test("sum of retired in snapshots equals final.retired", () => {
  assert.equal(snapshots.reduce((n, s) => n + s.retired, 0), final.retired);
});

test("number of snapshots equals final.cycles", () => {
  assert.equal(snapshots.length, final.cycles);
});

test("snapshots are independent copies (changing one does not change another)", () => {
  snapshots[0].registers.$t0 = 999;
  assert.notEqual(snapshots[1].registers.$t0, 999);
});

test("full run: correct final values with 2-bit", () => {
  assert.equal(final.registers.$t0, 4);
  assert.equal(final.registers.$t2, 2);
  assert.equal(final.branches, 10);
});
