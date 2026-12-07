import test from 'node:test';
import assert from 'node:assert/strict';
import { CompareBranchPredictors } from '../../dist/predictors/index.js';

const trace = [
  { pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100, actualTaken: false },
  { pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100, actualTaken: true },
  { pc: 0x1004, opcode: 'BNE', targetAddress: 0x0ff0, actualTaken: true },
];

test('CompareBranchPredictors compares independent candidates on the same trace', () => {
  const comparison = new CompareBranchPredictors(['always-not-taken', 'always-taken']);
  assert.deepEqual(comparison.predictorIds, ['always-not-taken', 'always-taken']);
  const results = comparison.compare(trace);
  assert.equal(results.length, 2);
  assert.equal(results[0].predictorId, 'always-not-taken');
  assert.equal(results[1].predictorId, 'always-taken');
  assert.equal(results[0].stats.predictionsIssued, 3);
  assert.equal(results[1].stats.predictionsIssued, 3);
  assert.equal(results[0].stats.correctPredictions, 1);
  assert.equal(results[1].stats.correctPredictions, 2);
});

test('per-candidate config and constructor defaults can be overridden per comparison', () => {
  const comparison = new CompareBranchPredictors(
    [{ id: 'bimodal-2bit' }, { id: 'gshare', config: { tableSize: 512, historyBits: 9 } }],
    { warmupBranches: 1, measuredInstructionCount: 20 },
  );
  const [result] = comparison.compare(trace, { measuredBranches: 2, includePerPc: false });
  assert.equal(result.warmupBranches, 1);
  assert.equal(result.measuredBranches, 2);
  assert.equal(result.stats.predictionsIssued, 2);
  assert.equal(result.stats.resolvedPredictions, 2);
  assert.equal(result.stats.perPc, undefined);
  assert.equal(result.measuredInstructionCount, 20);
  assert.equal(result.mpki, (result.stats.mispredictions / 20) * 1000);
});

test('static metadata is passed through for static predictor comparison', () => {
  const comparison = new CompareBranchPredictors(['cfg-probability']);
  const [result] = comparison.compare([
    { pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100, actualTaken: true, staticMetadata: { cfgTakenProbability: 0.9 } },
  ]);
  assert.equal(result.stats.correctPredictions, 1);
});

test('duplicate candidates and malformed trace rows are rejected', () => {
  assert.throws(() => new CompareBranchPredictors(['gshare', 'gshare']), /selected more than once/i);
  const comparison = new CompareBranchPredictors(['gshare']);
  assert.throws(() => comparison.compare([{ pc: 0, opcode: 'BEQ', targetAddress: 4, actualTaken: 'yes' }]), /actualTaken/i);
  assert.throws(() => new CompareBranchPredictors([]), /at least one predictor/i);
  assert.throws(() => new CompareBranchPredictors(['not-a-real-predictor']), /unknown|predictor/i);
});

test('omitted trace cycles continue after an explicitly supplied cycle', () => {
  const comparison = new CompareBranchPredictors(['gshare']);
  const mixedCycleTrace = [
    { pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100, actualTaken: false, resolutionCycle: 20 },
    { pc: 0x1004, opcode: 'BNE', targetAddress: 0x0ff0, actualTaken: true },
  ];
  const results = comparison.compare(mixedCycleTrace);
  assert.equal(results[0].stats.resolvedPredictions, 2);
});

test('reusing a comparison object starts each run from fresh predictor state', () => {
  const comparison = new CompareBranchPredictors(['bimodal-2bit']);
  const first = comparison.compare(trace);
  const second = comparison.compare(trace);
  assert.deepEqual(second, first);
});

test('setPredictors replaces the candidate list on the same comparison object', () => {
  const comparison = new CompareBranchPredictors(['gshare']);
  const firstObject = comparison;
  const originalResults = comparison.compare(trace);

  comparison.setPredictors(['always-not-taken', 'always-taken']);

  assert.equal(comparison, firstObject);
  assert.deepEqual(comparison.predictorIds, ['always-not-taken', 'always-taken']);
  const updatedResults = comparison.compare(trace);
  assert.deepEqual(updatedResults.map(({ predictorId }) => predictorId), [
    'always-not-taken',
    'always-taken',
  ]);
  assert.equal(updatedResults.length, 2);
  assert.equal(originalResults.length, 1);
  assert.equal(originalResults[0].predictorId, 'gshare');
});

test('setPredictors accepts custom candidate configuration and keeps default options', () => {
  const comparison = new CompareBranchPredictors(['gshare'], {
    warmupBranches: 1,
    measuredInstructionCount: 20,
  });

  comparison.setPredictors([
    'bimodal-2bit',
    { id: 'gshare', config: { tableSize: 512, historyBits: 9 } },
  ]);

  assert.deepEqual(comparison.predictorIds, ['bimodal-2bit', 'gshare']);
  const results = comparison.compare(trace);
  assert.equal(results.length, 2);
  assert.equal(results[0].warmupBranches, 1);
  assert.equal(results[1].warmupBranches, 1);
  assert.equal(results[0].measuredInstructionCount, 20);
  assert.equal(results[1].measuredInstructionCount, 20);
});

test('setPredictors starts new candidates with clean state', () => {
  const comparison = new CompareBranchPredictors(['always-not-taken']);
  comparison.compare(trace);

  comparison.setPredictors(['bimodal-2bit']);
  const afterReplacement = comparison.compare(trace);
  const freshComparison = new CompareBranchPredictors(['bimodal-2bit']);
  const fromFreshObject = freshComparison.compare(trace);

  assert.deepEqual(afterReplacement, fromFreshObject);
});

test('failed setPredictors leaves the previous selection active', () => {
  const comparison = new CompareBranchPredictors(['always-not-taken']);
  const before = comparison.compare(trace);

  assert.throws(() => comparison.setPredictors([]), /at least one predictor/i);
  assert.throws(() => comparison.setPredictors(['gshare', 'gshare']), /selected more than once/i);
  assert.throws(() => comparison.setPredictors(['gshare', 'not-a-real-predictor']), /unknown|predictor/i);
  assert.throws(
    () => comparison.setPredictors([{ id: 'gshare', config: { tableSize: 3 } }]),
    /power of two/i,
  );
  assert.deepEqual(comparison.predictorIds, ['always-not-taken']);
  assert.deepEqual(comparison.compare(trace), before);
});
