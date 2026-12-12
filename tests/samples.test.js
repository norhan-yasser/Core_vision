import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLES, getSample } from "../src/samples/index.js";
import { assemble } from "../src/parser/index.js";
test("there are 7 samples with unique ids", () => {
assert.equal(SAMPLES.length, 7);
assert.equal(new Set(SAMPLES.map((s) => s.id)).size, 7);
});
test("every sample has id, name, description and source", () => {
for (const s of SAMPLES) {
for (const key of ["id", "name", "description", "source"]) {
assert.equal(typeof s[key], "string", `${s.id} ${key}`);
}
}
});
test("every sample assembles with no errors", () => {
for (const s of SAMPLES) {
const program = assemble(s.source);
assert.deepEqual(program.errors, [], s.id);
assert.ok(program.instructions.length > 0, s.id);
}
});
test("getSample returns null for an unknown id", () => {
assert.equal(getSample("nope"), null);
assert.equal(getSample("nested-loop").id, "nested-loop");
});