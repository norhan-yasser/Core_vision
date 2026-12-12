/**
 * Branch Resolution Type.
 *
 * Defines the resolved branch event used to train a predictor after execution.
 */
import type { BranchInfo } from './BranchInfo.js';
import type { BranchPrediction } from './BranchPrediction.js';

/**
 * Actual branch outcome reported by the execution stage.
 * The prediction is included so the engine can verify the original request.
 */
export interface BranchResolution {
  readonly branch: BranchInfo;
  readonly prediction: BranchPrediction;
  readonly actualTaken: boolean;
  readonly resolutionCycle: number;
}