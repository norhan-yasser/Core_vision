/**
 * Block Branch Predictor Interface.
 *
 * Some published predictors operate on a fetch block and predict conditional
 * branches by rank, rather than accepting one independent PC-based request.
 */
import type { BranchInfo } from '../types/BranchInfo.js';
import type { BranchPrediction } from '../types/BranchPrediction.js';
import type { FetchBlockInputEvent } from '../types/PredictorInput.js';
import type { IBranchPredictor } from './IBranchPredictor.js';

export interface BlockBranchPrediction {
  readonly branch: BranchInfo;
  readonly prediction: BranchPrediction;
  /** One-based conditional-branch occurrence rank within the fetch block. */
  readonly rank: number;
}

export interface IBlockBranchPredictor extends IBranchPredictor {
  /** Predicts all conditional branches in one fetch block, in occurrence order. */
  predictBlock(block: FetchBlockInputEvent): readonly BlockBranchPrediction[];
}

export function isBlockBranchPredictor(value: unknown): value is IBlockBranchPredictor {
  return typeof value === 'object'
    && value !== null
    && 'predictBlock' in value
    && typeof (value as { predictBlock?: unknown }).predictBlock === 'function';
}
