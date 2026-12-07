import test from 'node:test';
import assert from 'node:assert/strict';
import * as publicApi from '../../dist/predictors/index.js';
import { PipelineBranchPredictor } from '../../dist/predictors/index.js';

const branch = (pc, targetAddress = pc + 0x40, opcode = 'BEQ') => ({ pc, opcode, targetAddress });

test('package root exposes exactly two runtime entry points', () => {
  assert.deepEqual(Object.keys(publicApi).sort(), ['CompareBranchPredictors', 'PipelineBranchPredictor']);
});

test('prediction returns the selected next address', () => {
  const notTaken = new PipelineBranchPredictor('always-not-taken');
  const ntTicket = notTaken.predict(branch(0x1000, 0x2000));
  assert.equal(ntTicket.predictedTaken, false);
  assert.equal(ntTicket.predictedNextAddress, 0x1004);
  notTaken.update(ntTicket, false);

  const taken = new PipelineBranchPredictor('always-taken');
  const tTicket = taken.predict(branch(0x1000, 0x2000));
  assert.equal(tTicket.predictedTaken, true);
  assert.equal(tTicket.predictedNextAddress, 0x2000);
  taken.update(tTicket, true);
});

test('nested branches are squashed automatically after the parent mispredicts', () => {
  const predictor = new PipelineBranchPredictor('always-not-taken');
  const parent = predictor.predict(branch(0x1000, 0x1100));
  const child = predictor.predict(branch(0x1010, 0x1200, 'BNE'));
  const grandchild = predictor.predict(branch(0x1018, 0x1300));

  predictor.update(parent, true);
  const report = predictor.getStats(100);
  assert.equal(report.stats.predictionsIssued, 3);
  assert.equal(report.stats.resolvedPredictions, 1);
  assert.equal(report.stats.mispredictions, 1);
  assert.equal(report.stats.squashedPredictions, 2);
  assert.equal(report.pendingPredictions, 0);
  assert.throws(() => predictor.update(child, false), /squashed prediction ticket/i);
  assert.throws(() => predictor.update(grandchild, false), /squashed prediction ticket/i);
});

test('a correctly predicted parent retires without cancelling its child subtree', () => {
  const predictor = new PipelineBranchPredictor('always-not-taken');
  const parent = predictor.predict(branch(0x1000, 0x1100));
  const child = predictor.predict(branch(0x1010, 0x1200, 'BNE'));
  const grandchild = predictor.predict(branch(0x1018, 0x1300));

  predictor.update(parent, false);
  predictor.update(child, true);
  assert.throws(() => predictor.update(grandchild, false), /squashed prediction ticket/i);

  const report = predictor.getStats();
  assert.equal(report.stats.predictionsIssued, 3);
  assert.equal(report.stats.resolvedPredictions, 2);
  assert.equal(report.stats.correctPredictions, 1);
  assert.equal(report.stats.mispredictions, 1);
  assert.equal(report.stats.squashedPredictions, 1);
  assert.equal(report.pendingPredictions, 0);
});

test('update enforces the in-order execute sequence', () => {
  const predictor = new PipelineBranchPredictor('always-taken');
  const first = predictor.predict(branch(0x1000));
  const second = predictor.predict(branch(0x1010));
  assert.throws(() => predictor.update(second, true), /fetch order/i);
  predictor.update(first, true);
  predictor.update(second, true);
  assert.equal(predictor.getStats().stats.correctPredictions, 2);
});

test('reset clears statistics and invalidates outstanding tickets', () => {
  const predictor = new PipelineBranchPredictor('bimodal-2bit');
  const ticket = predictor.predict(branch(0x1000));
  predictor.reset();
  assert.throws(() => predictor.update(ticket, true), /unknown|squashed/i);
  const report = predictor.getStats();
  assert.equal(report.stats.predictionsIssued, 0);
  assert.equal(report.pendingPredictions, 0);
});

test('branch input validation reports invalid addresses and metadata', () => {
  const predictor = new PipelineBranchPredictor('gshare');
  assert.throws(() => predictor.predict({ pc: -4, opcode: 'BEQ', targetAddress: 0x1000 }), /unsigned 32-bit/i);
  assert.throws(() => predictor.predict({ pc: 0x1000, opcode: 'BEQ', targetAddress: 0x2000, staticMetadata: { cfgTakenProbability: 1.2 } }), /probability/i);
  assert.throws(() => predictor.predict({ pc: 0x1000, opcode: '', targetAddress: 0x2000 }), /opcode/i);
});

test('MPKI is derived from the retired-instruction count', () => {
  const predictor = new PipelineBranchPredictor('always-not-taken');
  const ticket = predictor.predict(branch(0x1000));
  predictor.update(ticket, true);
  assert.equal(predictor.getStats(200).mpki, 5);
  assert.throws(() => predictor.getStats(0), /positive safe integer/i);
});

test('branch ancestry follows a predicted taken target address', () => {
  const predictor = new PipelineBranchPredictor('always-taken');
  const parent = predictor.predict(branch(0x1000, 0x1800));
  const child = predictor.predict(branch(0x1810, 0x1900, 'BNE'));

  assert.equal(parent.predictedNextAddress, 0x1800);
  predictor.update(parent, false);
  assert.equal(predictor.getStats().stats.squashedPredictions, 1);
  assert.throws(() => predictor.update(child, true), /squashed prediction ticket/i);
});

test('advanced input events require declared capabilities and strictly increasing sequence numbers', () => {
  const predictor = new PipelineBranchPredictor('mpp-tage', {
    availableInputs: [
      'branch-pc',
      'branch-opcode',
      'branch-target',
      'branch-outcome',
      'unconditional-branch-outcome',
    ],
  });

  const event = {
    kind: 'unconditional-branch',
    sequence: 7,
    pc: 0x1000,
    opcode: 'J',
    targetAddress: 0x1800,
    committedPath: true,
  };
  predictor.feedInput(event);
  assert.throws(() => predictor.feedInput(event), /strictly increasing/i);

  const branchOnly = new PipelineBranchPredictor('always-not-taken');
  assert.throws(() => branchOnly.feedInput(event), /does not provide/i);
});
