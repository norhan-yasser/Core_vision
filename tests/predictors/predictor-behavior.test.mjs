import test from 'node:test';
import assert from 'node:assert/strict';
import { PipelineBranchPredictor } from '../../dist/predictors/index.js';

function predict(predictor, overrides = {}) {
  return predictor.predict({
    pc: 0x1000,
    opcode: 'BEQ',
    targetAddress: 0x1100,
    ...overrides,
  });
}

test('fixed-direction predictors keep their documented direction', () => {
  const alwaysTaken = new PipelineBranchPredictor('always-taken');
  const takenTicket = predict(alwaysTaken);
  assert.equal(takenTicket.predictedTaken, true);
  alwaysTaken.update(takenTicket, false);
  assert.equal(predict(alwaysTaken).predictedTaken, true);

  const alwaysNotTaken = new PipelineBranchPredictor('always-not-taken');
  const notTakenTicket = predict(alwaysNotTaken);
  assert.equal(notTakenTicket.predictedTaken, false);
  alwaysNotTaken.update(notTakenTicket, true);
  assert.equal(predict(alwaysNotTaken).predictedTaken, false);
});

test('BTFNT compares the branch target with the MIPS32 fall-through address', () => {
  const predictor = new PipelineBranchPredictor('btfnt');
  assert.equal(predict(predictor, { pc: 0x1000, targetAddress: 0x0ff0 }).predictedTaken, true);
  assert.equal(predict(predictor, { pc: 0x1000, targetAddress: 0x1004 }).predictedTaken, false);
  assert.equal(predict(predictor, { pc: 0x1000, targetAddress: 0x1100 }).predictedTaken, false);
});

test('opcode heuristic uses the documented six MIPS32 opcode biases', () => {
  const predictor = new PipelineBranchPredictor('opcode-heuristic');
  const cases = [
    ['BEQ', false],
    ['BNE', true],
    ['BGTZ', true],
    ['BLEZ', false],
    ['BLTZ', false],
    ['BGEZ', true],
  ];
  for (const [opcode, expected] of cases) {
    assert.equal(predict(predictor, { opcode }).predictedTaken, expected, opcode);
  }
});

test('static metadata predictors honor their threshold, fallback and priority rules', () => {
  const cfg = new PipelineBranchPredictor('cfg-probability');
  assert.equal(predict(cfg, { staticMetadata: { cfgTakenProbability: 0.5 } }).predictedTaken, true);
  assert.equal(predict(cfg, { staticMetadata: { cfgTakenProbability: 0.49 } }).predictedTaken, false);
  assert.equal(predict(cfg).predictedTaken, false);

  const compiler = new PipelineBranchPredictor('compiler-hint');
  assert.equal(predict(compiler, { staticMetadata: { compilerHint: 'taken' } }).predictedTaken, true);
  assert.equal(predict(compiler, { staticMetadata: { compilerHint: 'not-taken' } }).predictedTaken, false);
  assert.equal(predict(compiler).predictedTaken, false);

  const profile = new PipelineBranchPredictor('profile-guided');
  assert.equal(predict(profile, { staticMetadata: { profileTakenProbability: 0.5 } }).predictedTaken, true);
  assert.equal(predict(profile, { staticMetadata: { profileTakenProbability: 0.1 } }).predictedTaken, false);

  const loop = new PipelineBranchPredictor('static-loop');
  assert.equal(predict(loop, { staticMetadata: { loop: { likelyTaken: false, isLoopBackEdge: true, expectedIterations: 20 } } }).predictedTaken, false);
  assert.equal(predict(loop, { staticMetadata: { loop: { isLoopBackEdge: true } } }).predictedTaken, true);
  assert.equal(predict(loop, { staticMetadata: { loop: { expectedIterations: 2 } } }).predictedTaken, true);
  assert.equal(predict(loop, { staticMetadata: { loop: { expectedIterations: 1 } } }).predictedTaken, false);
  assert.equal(predict(loop).predictedTaken, false);
});

test('Bimodal 2-bit counter exhibits hysteresis and saturates at its boundaries', () => {
  const predictor = new PipelineBranchPredictor('bimodal-2bit', {
    config: { tableSize: 16, initialState: 3 },
  });

  let ticket = predict(predictor);
  assert.equal(ticket.predictedTaken, true); // 11: strongly Taken
  predictor.update(ticket, false); // 11 -> 10

  ticket = predict(predictor);
  assert.equal(ticket.predictedTaken, true); // 10: weakly Taken
  predictor.update(ticket, false); // 10 -> 01

  ticket = predict(predictor);
  assert.equal(ticket.predictedTaken, false); // 01: weakly Not Taken
  predictor.update(ticket, false); // 01 -> 00

  ticket = predict(predictor);
  assert.equal(ticket.predictedTaken, false); // 00: strongly Not Taken
  predictor.update(ticket, false); // remains 00

  ticket = predict(predictor);
  assert.equal(ticket.predictedTaken, false);
  predictor.update(ticket, true); // 00 -> 01; one contrary result is not enough
  assert.equal(predict(predictor).predictedTaken, false);
});

test('One-Bit BHT replaces its stored outcome after every update', () => {
  const predictor = new PipelineBranchPredictor('one-bit-bht');

  let ticket = predict(predictor);
  assert.equal(ticket.predictedTaken, false); // default table is all zeroes
  predictor.update(ticket, true);

  ticket = predict(predictor);
  assert.equal(ticket.predictedTaken, true);
  predictor.update(ticket, false);

  assert.equal(predict(predictor).predictedTaken, false);
});
