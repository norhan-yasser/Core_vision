import { CompareBranchPredictors } from '../../dist/predictors/index.js';

const trace = [
  { pc: 0x1000, opcode: 'BNE', targetAddress: 0x0ff0, actualTaken: true },
  { pc: 0x1000, opcode: 'BNE', targetAddress: 0x0ff0, actualTaken: true },
  { pc: 0x1000, opcode: 'BNE', targetAddress: 0x0ff0, actualTaken: false },
];

const comparison = new CompareBranchPredictors(
  ['bimodal-2bit', 'gshare', 'tage', 'mpp'],
  { warmupBranches: 1, measuredInstructionCount: 40 },
);

const results = comparison.compare(trace);
for (const result of results) {
  console.log({
    predictor: result.predictorId,
    accuracyPercent: result.stats.accuracy,
    mispredictions: result.stats.mispredictions,
    mpki: result.mpki,
    estimatedStorageBytes: result.storage?.estimatedBytes,
  });
}
