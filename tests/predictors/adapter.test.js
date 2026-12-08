import { test } from "node:test";
import assert from "node:assert/strict";
import { createPredictor, runOnTrace, PREDICTOR_NAMES } from "../../src/predictors/index.js";
import * as fakes from "../../src/fakes/index.js";
import { createPipeline } from "../../src/pipeline/index.js";

const at = (i) => 0x00400000 + 4 * i;
const nestedSource = fakes.SAMPLES.find((s) => s.id === "nested-loop").source;
const nestedTrace = fakes.execute(fakes.assemble(nestedSource), 10000).trace;

test("exposes the 7 predictor names in order", () => {
  assert.deepEqual(PREDICTOR_NAMES, ["alwaysTaken", "alwaysNotTaken", "btfnt", "oneBit", "twoBit", "gshare", "tournament"]);
});

test("an unknown name throws UNKNOWN_PREDICTOR", () => {
  assert.throws(() => createPredictor("perceptron"), { message: "UNKNOWN_PREDICTOR: perceptron" });
  assert.throws(() => createPredictor("toString"), { message: "UNKNOWN_PREDICTOR: toString" });
});

test("every name gives a predictor with the fake's methods", () => {
  for (const name of PREDICTOR_NAMES) {
    const p = createPredictor(name);
    for (const m of ["predict", "update", "lastIndex", "getState", "squash"]) assert.equal(typeof p[m], "function", `${name}.${m}`);
  }
});

test("instances are independent", () => {
  for (const name of ["oneBit", "twoBit", "gshare", "tournament"]) {
    const a = createPredictor(name);
    const b = createPredictor(name);
    const fresh = b.getState();
    for (let i = 0; i < 4; i++) {
      a.predict(at(5), at(4));
      a.update(at(5), true);
    }
    assert.notDeepEqual(a.getState(), fresh, name);
    assert.deepEqual(b.getState(), fresh, name);
  }
});

test("nested loop accuracy matches the expected numbers", () => {
  const expected = { alwaysTaken: 70, alwaysNotTaken: 30, btfnt: 70, oneBit: 40, twoBit: 50, gshare: 20, tournament: 30 };
  for (const name of PREDICTOR_NAMES) {
    assert.equal(runOnTrace(createPredictor(name), nestedTrace).accuracy, expected[name], name);
  }
});

test("nested loop indexes and states match the fake predictors", () => {
  for (const name of fakes.PREDICTOR_NAMES) {
    const real = runOnTrace(createPredictor(name), nestedTrace).perBranch;
    const fake = fakes.runOnTrace(fakes.createPredictor(name), nestedTrace).perBranch;
    assert.deepEqual(real.map((b) => b.index), fake.map((b) => b.index), `${name} index`);
    assert.deepEqual(real.map((b) => b.stateAfter), fake.map((b) => b.stateAfter), `${name} state`);
  }
});

test("runOnTrace returns the fake's result shape", () => {
  const r = runOnTrace(createPredictor("twoBit"), nestedTrace);
  assert.deepEqual(Object.keys(r), ["accuracy", "correct", "incorrect", "perBranch"]);
  assert.deepEqual(Object.keys(r.perBranch[0]), ["n", "pc", "predicted", "actual", "correct", "index", "stateBefore", "stateAfter"]);
  assert.equal(r.correct + r.incorrect, 10);
});

test("getState shape matches section 9 for every type", () => {
  for (const name of ["alwaysTaken", "alwaysNotTaken", "btfnt"]) {
    assert.deepEqual(createPredictor(name).getState(), { type: name });
  }
  assert.deepEqual(createPredictor("oneBit").getState(), { type: "oneBit", table: Array(16).fill(0) });
  assert.deepEqual(createPredictor("twoBit").getState(), { type: "twoBit", table: Array(16).fill(1) });
  assert.deepEqual(createPredictor("gshare").getState(), { type: "gshare", ghr: 0, historyBits: 4, table: Array(16).fill(1) });

  const t = createPredictor("tournament");
  const s = t.getState();
  assert.deepEqual(Object.keys(s), ["type", "ghr", "localHistory", "localTable", "globalTable", "selector", "chosen"]);
  assert.equal(s.type, "tournament");
  assert.equal(s.ghr, 0);
  assert.equal(s.chosen, null);
  for (const key of ["localHistory", "localTable", "globalTable", "selector"]) {
    assert.equal(s[key].length, 16, key);
    assert.ok(s[key].every(Number.isInteger), key);
  }
  t.predict(at(5), at(4));
  assert.ok(["local", "global"].includes(t.getState().chosen));
});

test("config sets table size and history bits, and ignores keys a predictor does not use", () => {
  const g = createPredictor("gshare", { tableSize: 32, historyBits: 6, forwarding: false }).getState();
  assert.equal(g.table.length, 32);
  assert.equal(g.historyBits, 6);
  assert.equal(createPredictor("twoBit", { tableSize: 8, initialState: 2, counterBits: 2 }).getState().table.join(), "2,2,2,2,2,2,2,2");
  assert.deepEqual(createPredictor("oneBit", { initialState: 1 }).getState().table, Array(16).fill(0));
  assert.deepEqual(createPredictor("alwaysTaken", { tableSize: 64, historyBits: 8 }).getState(), { type: "alwaysTaken" });
  assert.equal(createPredictor("tournament", { tableSize: 8, historyBits: 3 }).getState().localTable.length, 8);
});

test("oneBit uses (pc >>> 2) % tableSize as its index", () => {
  for (let pc = at(0); pc < at(64); pc += 4) {
    const p = createPredictor("oneBit");
    p.predict(pc, pc);
    assert.equal(p.lastIndex(), (pc >>> 2) % 16);
  }
});

test("update out of fetch order throws PREDICTOR_ORDER", () => {
  const p = createPredictor("twoBit");
  assert.throws(() => p.update(at(5), true), /^Error: PREDICTOR_ORDER: update for 0x00400014 but oldest pending ticket is none$/);
  p.predict(at(5), at(4));
  p.predict(at(7), at(2));
  assert.throws(() => p.update(at(7), true), /^Error: PREDICTOR_ORDER: update for 0x0040001c but oldest pending ticket is 0x00400014$/);
});

test("a mispredicted branch cancels the younger wrong-path ticket", () => {
  const p = createPredictor("gshare");
  const before = p.getState();
  assert.equal(p.predict(at(5), at(4)), false);
  p.predict(at(7), at(2));
  p.update(at(5), true);
  assert.equal(p.engine.pendingPredictionCount, 0);
  assert.equal(p.getState().ghr, 1);
  assert.deepEqual(p.getState().table, before.table.map((v, i) => (i === 5 ? 2 : v)));
  p.squash();
  p.predict(at(5), at(4));
  p.update(at(5), true);
  assert.equal(p.engine.pendingPredictionCount, 0);
});

test("nested loop in the pipeline cancels the wrong-path bne fetched in cycle 8", () => {
  const p = createPredictor("twoBit");
  const pending = [];
  const spy = {
    predict: (pc, t) => p.predict(pc, t),
    update: (pc, t) => { p.update(pc, t); pending.push(p.engine.pendingPredictionCount); },
    squash: () => p.squash(),
    getState: () => p.getState(),
  };
  const result = createPipeline({ program: fakes.assemble(nestedSource), predictor: spy, config: { forwarding: true } }).run();
  assert.equal(result.snapshots.length, 38);
  assert.deepEqual(result.snapshots[7].flush, { flushedIndexes: [6, 7] });
  assert.equal(pending[0], 0);
  assert.equal(p.engine.pendingPredictionCount, 0);
});

const build = (rows) => ({
  instructions: rows.map((o, i) => ({ rs: null, rt: null, rd: null, imm: null, targetAddress: null, ...o, index: i, pc: at(i) })),
});

const jrInLoop = build([
  { op: "LUI", rt: 31, imm: 0x40, text: "lui $ra, 0x40" },
  { op: "ORI", rt: 31, rs: 31, imm: 0x2c, text: "ori $ra, $ra, 0x2c" },
  { op: "ADDI", rt: 10, rs: 0, imm: 3, text: "addi $t2, $zero, 3" },
  { op: "ADDI", rt: 9, rs: 0, imm: 0, text: "addi $t1, $zero, 0" },
  { op: "ADDI", rt: 11, rs: 0, imm: 0, text: "addi $t3, $zero, 0" },
  { op: "ADDI", rt: 9, rs: 9, imm: 1, text: "addi $t1, $t1, 1" },
  { op: "ADDI", rt: 9, rs: 9, imm: 1, text: "addi $t1, $t1, 1" },
  { op: "BEQ", rs: 8, rt: 10, targetAddress: at(13), text: "beq $t0, $t2, END" },
  { op: "ADDI", rt: 8, rs: 8, imm: 1, text: "addi $t0, $t0, 1" },
  { op: "JR", rs: 31, text: "jr $ra" },
  { op: "ADDI", rt: 17, rs: 0, imm: 100, text: "addi $s1, $zero, 100" },
  { op: "BNE", rs: 8, rt: 10, targetAddress: at(5), text: "bne $t0, $t2, LOOP" },
  { op: "ADDI", rt: 11, rs: 0, imm: 7, text: "addi $t3, $zero, 7" },
  { op: "ADDI", rt: 16, rs: 0, imm: 1, text: "addi $s0, $zero, 1" },
]);

function runJrLoop(name, config) {
  const p = createPredictor(name, config);
  let before = [];
  const squashes = [];
  const spy = {
    predict(pc, t) { before.push(p.getState()); return p.predict(pc, t); },
    update(pc, t) { p.update(pc, t); before = p.tickets.length ? before.slice(1) : []; },
    squash() {
      const pending = p.tickets.length;
      const expected = before[0];
      const was = p.getState();
      p.squash();
      if (pending) squashes.push({ expected, was, after: p.getState() });
      before = [];
    },
    getState: () => p.getState(),
  };
  const result = createPipeline({ program: jrInLoop, predictor: spy, config: { forwarding: true } }).run();
  return { p, result, squashes };
}

for (const [name, config] of [["gshare", {}], ["gshare", { initialState: 2 }], ["tournament", {}]]) {
  test(`jr flush squashes a predicted branch and restores ${name} ${JSON.stringify(config)} exactly`, () => {
    const { p, result, squashes } = runJrLoop(name, config);
    assert.equal(squashes.length, 3);
    assert.ok(squashes.some((s) => JSON.stringify(s.was) !== JSON.stringify(s.after)), "squash had something to undo");
    for (const s of squashes) assert.deepEqual(s.after, s.expected);
    assert.equal(p.engine.pendingPredictionCount, 0);
    assert.equal(p.tickets.length, 0);

    const regs = result.final.registers;
    assert.deepEqual([regs.$t0, regs.$t1, regs.$t2, regs.$t3, regs.$s0, regs.$s1, regs.$ra], [3, 6, 3, 7, 1, 0, at(11)]);

    const resolved = result.snapshots.filter((s) => s.branchResolved).map((s, n) => ({
      n, pc: s.branchResolved.pc, target: s.branchResolved.pc === at(7) ? at(13) : at(5), taken: s.branchResolved.actual,
    }));
    assert.equal(resolved.map((r) => (r.taken ? "T" : "N")).join(""), "NTNTNN");
    const reference = runOnTrace(createPredictor(name, config), resolved).perBranch.map((b) => b.predicted);
    assert.deepEqual(result.snapshots.filter((s) => s.branchResolved).map((s) => s.branchResolved.predicted), reference);
  });
}
