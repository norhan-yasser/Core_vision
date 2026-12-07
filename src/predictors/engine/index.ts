/** Stable package entry point: two public runtime classes. */
export { PipelineBranchPredictor, CompareBranchPredictors } from './runtime/BranchEngine.js';
export type {
  BranchInput,
  PredictionTicket,
  PipelineBranchPredictorOptions,
  PipelinePredictionReport,
  PredictorSelection,
  ResolvedBranchInput,
} from './runtime/BranchEngine.js';
export type { BenchmarkOptions, ComparisonResult } from './runtime/PredictorComparisonRunner.js';
export type { PredictorStorageEstimate } from './runtime/StorageEstimator.js';
export type { PredictorConfig } from './core/types/PredictorConfig.js';
export type { PredictorInputEvent, PredictorInputFeature } from './core/types/PredictorInput.js';
export type { PredictorStatsSnapshot } from './core/types/PredictorStats.js';
