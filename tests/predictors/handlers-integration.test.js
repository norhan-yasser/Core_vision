import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SAMPLES } from "../../src/fakes/index.js";
import { PREDICTOR_NAMES } from "../../src/predictors/index.js";

const src = new URL("../../src/", import.meta.url);
const original = await readFile(new URL("server/handlers.js", src), "utf8");
const fakesImport = 'import { assemble, execute, createPredictor, runOnTrace, PREDICTOR_NAMES, SAMPLES } from "../fakes/index.js";';
assert.ok(original.includes(fakesImport), "handlers.js import line changed");
const swapped = original
  .replace(fakesImport, [
    `import { assemble, execute, SAMPLES } from "${new URL("fakes/index.js", src)}";`,
    `import { createPredictor, runOnTrace, PREDICTOR_NAMES } from "${new URL("predictors/index.js", src)}";`,
  ].join("\n"))
  .replace('from "../pipeline/index.js"', `from "${new URL("pipeline/index.js", src)}"`);

const dir = await mkdtemp(join(tmpdir(), "handlers-adapter-"));
const file = join(dir, "handlers.mjs");
await writeFile(file, swapped);
const h = await import(pathToFileURL(file).href);
after(() => rm(dir, { recursive: true, force: true }));

test("the swapped handlers use the adapter", () => {
  const { status, body } = h.run({ source: SAMPLES[0].source, predictors: ["tournament"] });
  assert.equal(status, 200);
  assert.equal(body.results[0].predictor, "tournament");
});

for (const sample of SAMPLES) {
  for (const forwarding of [true, false]) {
    test(`pipeline matches the reference: ${sample.id}, forwarding ${forwarding ? "on" : "off"}, all 7 predictors`, () => {
      for (const predictor of PREDICTOR_NAMES) {
        const { status, body } = h.pipeline({ source: sample.source, predictor, config: { forwarding } });
        assert.equal(status, 200, `${predictor}: ${JSON.stringify(body.error)}`);
        assert.equal(body.check.matchesReference, true, predictor);
        const types = new Set(body.snapshots.map((s) => s.predictorState.type));
        assert.deepEqual([...types], [predictor], predictor);
      }
    });
  }
}

test("run ranks all 7 predictors on the nested loop", () => {
  const nested = SAMPLES.find((s) => s.id === "nested-loop").source;
  const { status, body } = h.run({ source: nested, predictors: PREDICTOR_NAMES });
  assert.equal(status, 200);
  const accuracy = Object.fromEntries(body.results.map((r) => [r.predictor, r.accuracy]));
  assert.deepEqual(accuracy, { alwaysTaken: 70, alwaysNotTaken: 30, btfnt: 70, oneBit: 40, twoBit: 50, gshare: 20, tournament: 30 });
  assert.ok(["alwaysTaken", "btfnt"].includes(body.winner));
});

test("pipelineCompare runs all 7 predictors with a custom config", () => {
  const nested = SAMPLES.find((s) => s.id === "nested-loop").source;
  const { status, body } = h.pipelineCompare({ source: nested, predictors: PREDICTOR_NAMES, config: { tableSize: 32, historyBits: 6, forwarding: true } });
  assert.equal(status, 200);
  assert.equal(body.results.length, 7);
});

test("an unknown predictor is rejected", () => {
  const { status, body } = h.pipeline({ source: SAMPLES[0].source, predictor: "perceptron" });
  assert.equal(status, 400);
  assert.equal(body.error.code, "UNKNOWN_PREDICTOR");
});
