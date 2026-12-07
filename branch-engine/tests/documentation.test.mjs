import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getPredictorCatalog } from '../dist/registry/PredictorCatalog.js';

const algorithmGuide = await readFile(new URL('../docs/algorithms.md', import.meta.url), 'utf8');
const usageGuide = await readFile(new URL('../docs/usage.md', import.meta.url), 'utf8');
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');

test('algorithm guide documents every enabled predictor ID', () => {
  for (const predictor of getPredictorCatalog()) {
    assert.ok(algorithmGuide.includes(`\`${predictor.id}\``), `missing algorithm guide entry: ${predictor.id}`);
  }
});

test('the usage guide covers the two runtime exports and the public lifecycle', () => {
  assert.match(readme, /PipelineBranchPredictor/);
  assert.match(readme, /CompareBranchPredictors/);
  assert.match(usageGuide, /predict\(\)/);
  assert.match(usageGuide, /update\(ticket, actualTaken\)/);
  assert.match(usageGuide, /getStats\(/);
  assert.match(usageGuide, /reset\(\)/);
  assert.match(usageGuide, /feedInput\(/);
  assert.match(usageGuide, /new CompareBranchPredictors/);
  assert.match(usageGuide, /\.setPredictors\(selections\)/);
  assert.match(usageGuide, /replacement is atomic/i);
  assert.match(usageGuide, /PredictorStorageEstimate/);
  assert.match(usageGuide, /PipelinePredictionReport/);
  assert.match(usageGuide, /mispredictionRate/);
});
