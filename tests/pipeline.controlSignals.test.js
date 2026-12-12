import { test } from "node:test";
import assert from "node:assert/strict";
import { assemble } from "../src/parser/index.js";
import { getSample } from "../src/samples/index.js";
import { createPipeline } from "../src/pipeline/index.js";
import { createPredictor } from "../src/predictors/index.js";
import { getControlSignals } from "../src/control/controlUnit.js";

const STAGES = ["ID", "EX", "MEM", "WB"];

function run(id, forwarding = true) {
  const program = assemble(getSample(id).source);
  const { snapshots } = createPipeline({ program, predictor: createPredictor("twoBit"), config: { forwarding } }).run();
  return { program, snapshots };
}

const samples = ["nested-loop", "simple-loop", "load-use", "conditional-branches", "alternating", "data-hazard", "branch-misprediction"];

test("controlSignals has exactly the ID, EX, MEM and WB keys in every snapshot", () => {
  for (const id of samples) {
    for (const s of run(id).snapshots) assert.deepEqual(Object.keys(s.controlSignals), STAGES, `${id} cycle ${s.cycle}`);
  }
});

test("each stage carries the control signals of the instruction shown in it", () => {
  for (const id of samples) {
    for (const forwarding of [true, false]) {
      const { program, snapshots } = run(id, forwarding);
      for (const s of snapshots) {
        for (const stage of STAGES) {
          const slot = s.stages[stage];
          const expected = slot && slot.valid ? getControlSignals(program.instructions[slot.index]) : null;
          assert.deepEqual(s.controlSignals[stage], expected, `${id} fwd ${forwarding} cycle ${s.cycle} ${stage}`);
        }
      }
    }
  }
});

test("bubbles and flushed stages have null control signals", () => {
  const { snapshots } = run("nested-loop");
  let bubbles = 0;
  for (const s of snapshots) {
    for (const stage of STAGES) {
      if (!s.stages[stage]) {
        bubbles++;
        assert.equal(s.controlSignals[stage], null);
      }
    }
  }
  assert.ok(bubbles > 0);
});

test("in the nested loop misprediction cycle the flushed ID stage is null", () => {
  const s = run("nested-loop").snapshots[7];
  assert.deepEqual(s.flush, { flushedIndexes: [6, 7] });
  assert.equal(s.stages.ID.valid, false);
  assert.equal(s.controlSignals.ID, null);
  assert.equal(s.controlSignals.EX.Branch, 1);
  assert.equal(s.controlSignals.EX.ALUOp, "01");
});

test("in a load-use stall ID keeps the stalled instruction and the bubble reaches EX next cycle", () => {
  const { program, snapshots } = run("load-use");
  const stalls = snapshots.filter((s) => s.stall);
  assert.equal(stalls.length, 1);
  const s = stalls[0];
  const next = snapshots[s.cycle];
  const add = getControlSignals(program.instructions[s.stages.ID.index]);
  assert.equal(s.controlSignals.EX.MemRead, 1);
  assert.equal(s.controlSignals.EX.MemToReg, 1);
  assert.deepEqual(s.controlSignals.ID, add);
  assert.deepEqual(next.controlSignals.ID, add);
  assert.equal(next.stages.EX, null);
  assert.equal(next.controlSignals.EX, null);
  assert.equal(next.controlSignals.MEM.MemRead, 1);
});
