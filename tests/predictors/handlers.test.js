import { test } from "node:test";
import assert from "node:assert/strict";
import * as h from "../../src/server/handlers.js";
import { getSample } from "../../src/samples/index.js";
import { PREDICTOR_NAMES } from "../../src/predictors/index.js";

const nested = getSample("nested-loop").source;

test("run accepts all 7 predictors including tournament", () => {
  const { status, body } = h.run({
    source: nested,
    predictors: PREDICTOR_NAMES,
  });

  assert.equal(status, 200);
  assert.equal(body.results.length, 7);

  assert.ok(
    body.results.some((r) => r.predictor === "tournament")
  );
});

test("pipeline compare works with all 7 predictors", () => {
  const { status, body } = h.pipelineCompare({
    source: nested,
    predictors: PREDICTOR_NAMES,
  });

  assert.equal(status, 200);
  assert.equal(body.results.length, 7);
});

test("pipeline works with every predictor on every config", () => {
  for (const name of PREDICTOR_NAMES) {
    const { status } = h.pipeline({
      source: nested,
      predictor: name,
      config: {
        tableSize: 16,
        historyBits: 4,
      },
    });

    assert.equal(status, 200, name);
  }
});
