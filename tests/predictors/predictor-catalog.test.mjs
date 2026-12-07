import test from 'node:test';
import assert from 'node:assert/strict';
import { PipelineBranchPredictor } from '../../dist/predictors/index.js';
import { getPredictorCatalog } from '../../dist/predictors/registry/PredictorCatalog.js';

test('the documented catalog has 41 unique, enabled predictors', () => {
  const catalog = getPredictorCatalog();
  assert.equal(catalog.length, 41);
  assert.equal(new Set(catalog.map((item) => item.id)).size, catalog.length);
  assert.ok(catalog.every((item) => item.enabled));
});

test('every catalog predictor supports the standard predict/update lifecycle', { timeout: 120_000 }, () => {
  for (const metadata of getPredictorCatalog()) {
    const predictor = new PipelineBranchPredictor(metadata.id);
    const ticket = predictor.predict({ pc: 0x1000, opcode: 'BNE', targetAddress: 0x0ff0 });
    assert.equal(ticket.predictorId, metadata.id, `${metadata.id} ticket ID`);
    assert.equal(typeof ticket.predictedTaken, 'boolean', `${metadata.id} direction`);
    assert.equal(typeof ticket.predictedNextAddress, 'number', `${metadata.id} next address`);
    predictor.update(ticket, ticket.predictedTaken);
    assert.equal(predictor.getStats().stats.correctPredictions, 1, `${metadata.id} update`);
  }
});
