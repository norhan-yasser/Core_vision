import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLES, getSample } from "../../src/samples/index.js";
import { assemble } from "../../src/parser/index.js";
import { execute } from "../../src/exec/index.js";
import {
  createPredictor,
  runOnTrace,
  PREDICTOR_NAMES,
} from "../../src/predictors/index.js";

const NESTED_ACCURACY = {
  alwaysTaken: 70,
  alwaysNotTaken: 30,
  btfnt: 70,
  oneBit: 40,
  twoBit: 50,
  gshare: 20,
  tournament: 30,
};

test("there are exactly the 7 predictors", () => {
  assert.deepEqual(
    [...PREDICTOR_NAMES].sort(),
    Object.keys(NESTED_ACCURACY).sort()
  );
});

for (const sample of SAMPLES) {
  test(`${sample.id}: every predictor runs on the real trace`, () => {
    const { trace } = execute(assemble(sample.source));

    for (const name of PREDICTOR_NAMES) {
      const result = runOnTrace(createPredictor(name), trace);

      assert.equal(result.perBranch.length, trace.length, name);

      if (trace.length > 0) {
        assert.ok(
          result.accuracy >= 0 && result.accuracy <= 100,
          name
        );
      }
    }
  });
}

test("nested loop accuracies on the real trace", () => {
  const { trace } = execute(
    assemble(getSample("nested-loop").source)
  );

  for (const [name, accuracy] of Object.entries(NESTED_ACCURACY)) {
    assert.equal(
      runOnTrace(createPredictor(name), trace).accuracy,
      accuracy,
      name
    );
  }
});
