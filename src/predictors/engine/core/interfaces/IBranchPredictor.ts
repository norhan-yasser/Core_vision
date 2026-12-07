/**
 * Branch Predictor Interface.
 *
 * Defines the common API implemented by every predictor and consumed by the pipeline simulator and runtime wrappers.
 */
import type { BranchInfo } from '../types/BranchInfo.js';
import type { BranchPrediction } from '../types/BranchPrediction.js';
import type { BranchResolution } from '../types/BranchResolution.js';
import type { PredictorRecovery } from '../types/PredictorRecovery.js';
import type { PredictorMetadata } from '../types/PredictorMetadata.js';
import type { NonConditionalControlFlowEvent } from '../types/ControlFlowEvent.js';

/**
 * Common public contract implemented by every branch direction predictor.
 * The simulator uses this interface without depending on an algorithm family.
 */
export interface IBranchPredictor {
  /** Read-only catalog metadata describing the predictor implementation. */
  readonly metadata: PredictorMetadata;
  /** Predicts the direction of a branch and records its dynamic context. */
  predict(branch: BranchInfo): BranchPrediction;
  /**
   * Optional first phase for predictors with a source-defined speculative
   * history callback. Call when the branch outcome becomes available; the
   * predictor may advance histories and perform speculative training while
   * retaining its prediction token for the later resolution phase.
   */
  historyUpdate?(resolution: BranchResolution): void;
  /**
   * Optional second phase matching the author's table/combiner update callback.
   * Call once the branch reaches the predictor's update/retirement point.
   */
  resolveUpdate?(resolution: BranchResolution): void;
  /**
   * Trains the predictor with the actual outcome of a resolved branch.
   * For phased predictors, this remains a serial convenience wrapper that
   * performs historyUpdate() followed immediately by resolveUpdate().
   */
  update(resolution: BranchResolution): void;
  /**
   * Optional side-channel for predictors that use unconditional jumps,
   * indirect transfers or returns in their path/local histories. Ordinary
   * predictors and callers that only model conditional branches can omit it.
   */
  observeControlFlow?(event: NonConditionalControlFlowEvent): void;
  /** Restores speculative state and removes predictions from the wrong path. */
  recover(recovery: PredictorRecovery): void;
  /** Returns tables, histories, pending contexts and statistics to initial state. */
  reset(): void;
}