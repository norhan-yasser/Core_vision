import { test } from "node:test";
import assert from "node:assert/strict";
import { getSample } from "../../src/samples/index.js";
import { assemble } from "../../src/parser/index.js";
import { execute } from "../../src/exec/index.js";
import { createPipeline } from "../../src/pipeline/index.js";
import { createPredictor } from "../../src/predictors/index.js";

const EXPECTED = {
  "nested-loop": { registers: { $t0: 4, $t1: 4, $t2: 2, $t3: 2 }, memory: {}, branches: "TTTNTTTTNN" },
  "simple-loop": { registers: { $t0: 5, $t1: 5, $t2: 5 }, memory: {}, branches: "TTTTN" },
  "load-use": { registers: { $s0: 0x10010000, $t0: 21, $t1: 42, $t2: 21 }, memory: { "0x10010004": 21 }, branches: "" },
  "conditional-branches": { registers: { $t0: 5, $t1: 5, $t2: 110, $t3: 7, $t4: 110 }, memory: {}, branches: "TN" },
  "alternating": { registers: { $t0: 6, $t1: 6, $t2: 3, $t3: 0, $t4: 1 }, memory: {}, branches: "TTNTTTNTTTNN" },
  "data-hazard": { registers: { $t0: 36, $t1: 24, $t2: 12, $t3: 36, $t5: 2, $t6: 2 }, memory: {}, branches: "TN" },
  "branch-misprediction": { registers: { $t0: 2, $t1: 2, $t2: 4, $t3: 4 }, memory: {}, branches: "TNTTNTTNTTNN" },
};

const PREDICTORS = ["alwaysTaken", "twoBit", "gshare"];

for (const [id, expected] of Object.entries(EXPECTED)) {
  const program = assemble(getSample(id).source);

  test(`${id}: execute gives the expected registers, memory and branch pattern`, () => {
    assert.deepEqual(program.errors, []);
    const result = execute(program);
    for (const [reg, value] of Object.entries(expected.registers)) assert.equal(result.finalRegisters[reg], value, reg);
    for (const [addr, value] of Object.entries(expected.memory)) assert.equal(result.finalMemory[addr], value, addr);
    assert.equal(result.trace.map((b) => (b.taken ? "T" : "N")).join(""), expected.branches);
  });

  for (const forwarding of [true, false]) {
    test(`${id}: pipeline with forwarding ${forwarding ? "on" : "off"} matches execute for alwaysTaken, twoBit and gshare`, () => {
      const reference = execute(program);
      for (const name of PREDICTORS) {
        const { final } = createPipeline({ program, predictor: createPredictor(name), config: { forwarding } }).run(10000);
        assert.deepEqual(final.registers, reference.finalRegisters, `${name} registers`);
        assert.deepEqual(final.memory, reference.finalMemory, `${name} memory`);
      }
    });
  }
}
