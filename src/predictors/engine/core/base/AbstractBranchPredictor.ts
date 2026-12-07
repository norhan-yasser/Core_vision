/**
 * Abstract Branch Predictor.
 *
 * Implements the shared prediction lifecycle, including input validation, pending dynamic IDs, immutable prediction data and speculative recovery bookkeeping.
 */
import type { IBranchPredictor } from '../interfaces/IBranchPredictor.js';
import type { BranchInfo } from '../types/BranchInfo.js';
import type { BranchPrediction } from '../types/BranchPrediction.js';
import type { BranchResolution } from '../types/BranchResolution.js';
import type { PredictorRecovery } from '../types/PredictorRecovery.js';
import type { PredictorMetadata } from '../types/PredictorMetadata.js';
import { validateBranchInfo } from '../../utils/Validation.js';

/**
 * Creates a deeply frozen copy of serializable prediction context data.
 */
function immutableCopy<T>(value: T): T {
  if (Array.isArray(value)) return Object.freeze(value.map((item) => immutableCopy(item))) as T;
  if (value !== null && typeof value === 'object') {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) copy[key] = immutableCopy(item);
    return Object.freeze(copy) as T;
  }
  return value;
}

/**
 * Internal state retained while a dynamic branch prediction is unresolved.
 * Checkpoints and predictor-specific state are kept outside the public result.
 */
export interface PendingPredictionContext {
  readonly branch: BranchInfo;
  readonly prediction: BranchPrediction;
  readonly checkpoint?: unknown;
  readonly state?: unknown;
  resolved: boolean;
  mispredicted: boolean;
}

/**
 * Shared base for predictors that need pending-context and recovery bookkeeping.
 * Concrete implementations provide the algorithm-specific prediction lifecycle.
 */
export abstract class AbstractBranchPredictor implements IBranchPredictor {
  readonly metadata: PredictorMetadata;
  private readonly pending = new Map<string, PendingPredictionContext>();

  protected constructor(metadata: PredictorMetadata) { this.metadata = metadata; }

  abstract predict(branch: BranchInfo): BranchPrediction;
  abstract update(resolution: BranchResolution): void;
  abstract recover(recovery: PredictorRecovery): void;
  abstract reset(): void;

  /** Validates the branch and rejects duplicate unresolved dynamic IDs. */
  protected validatePredictionRequest(branch: BranchInfo): void {
    validateBranchInfo(branch);
    if (this.pending.has(branch.dynamicId)) throw new Error(`Duplicate unresolved dynamicId: ${branch.dynamicId}`);
  }

  /** Stores an immutable prediction and its private checkpoint/state context. */
  protected issuePrediction(
    branch: BranchInfo,
    predictedTaken: boolean,
    options: { confidence?: number; debugInfo?: Readonly<Record<string, unknown>>; checkpoint?: unknown; state?: unknown } = {},
  ): BranchPrediction {
    this.validatePredictionRequest(branch);
    if (typeof predictedTaken !== 'boolean') throw new TypeError('predictedTaken must be a boolean.');
    if (options.confidence !== undefined && (!Number.isFinite(options.confidence) || options.confidence < 0 || options.confidence > 1)) {
      throw new RangeError('Prediction confidence must be between 0 and 1.');
    }
    const prediction: BranchPrediction = {
      dynamicId: branch.dynamicId,
      predictedTaken,
      ...(options.confidence === undefined ? {} : { confidence: options.confidence }),
      ...(options.debugInfo === undefined ? {} : { debugInfo: immutableCopy(options.debugInfo) }),
    };
    const frozenPrediction = Object.freeze(prediction);
    const context: PendingPredictionContext = {
      branch: immutableCopy(branch),
      prediction: frozenPrediction,
      ...(options.checkpoint === undefined ? {} : { checkpoint: options.checkpoint }),
      ...(options.state === undefined ? {} : { state: options.state }),
      resolved: false,
      mispredicted: false,
    };
    this.pending.set(branch.dynamicId, context);
    return frozenPrediction;
  }

  /** Returns the unresolved context associated with a dynamic branch ID. */
  protected pendingContext(dynamicId: string): PendingPredictionContext {
    const context = this.pending.get(dynamicId);
    if (!context) throw new Error(`No pending prediction found for dynamicId: ${dynamicId}`);
    return context;
  }

  /** Capture one branch context before a phased child callback changes its status. */
  protected capturePendingContext(dynamicId: string): PendingPredictionContext {
    const context = this.pendingContext(dynamicId);
    return {
      ...context,
      branch: immutableCopy(context.branch),
      prediction: context.prediction,
    };
  }

  /** Restore one branch context for a parent predictor's deterministic callback replay. */
  protected restorePendingContext(snapshot: PendingPredictionContext): void {
    if (!snapshot || typeof snapshot.branch?.dynamicId !== 'string' || snapshot.branch.dynamicId.length === 0) {
      throw new TypeError('Pending prediction context snapshot is invalid.');
    }
    this.pending.set(snapshot.branch.dynamicId, {
      ...snapshot,
      branch: immutableCopy(snapshot.branch),
      prediction: snapshot.prediction,
    });
  }

  /** Return a stable view of pending contexts for lifecycle-order validation. */
  protected pendingContextsSnapshot(): readonly PendingPredictionContext[] {
    return Object.freeze(Array.from(this.pending.values(), (context) => ({
      ...context,
      branch: immutableCopy(context.branch),
      prediction: context.prediction,
    })));
  }

  /** Remove predictor-local bookkeeping even when a child already resolved correctly. */
  protected forgetPendingContext(dynamicId: string): boolean {
    return this.pending.delete(dynamicId);
  }

  /** Checks that a resolution matches the original pending branch prediction. */
  protected validateResolution(resolution: BranchResolution): PendingPredictionContext {
    if (!resolution || typeof resolution.actualTaken !== 'boolean') throw new TypeError('BranchResolution.actualTaken must be a boolean.');
    validateBranchInfo(resolution.branch);
    if (!Number.isInteger(resolution.resolutionCycle) || resolution.resolutionCycle < 0) throw new RangeError('resolutionCycle must be a non-negative integer.');
    const context = this.pendingContext(resolution.branch.dynamicId);
    if (context.resolved) throw new Error(`Prediction ${resolution.branch.dynamicId} has already been resolved.`);
    if (resolution.prediction.dynamicId !== context.prediction.dynamicId || resolution.prediction.predictedTaken !== context.prediction.predictedTaken) {
      throw new Error('BranchResolution does not match the original prediction.');
    }
    if (resolution.branch.pc !== context.branch.pc || resolution.branch.opcode !== context.branch.opcode || resolution.branch.targetAddress !== context.branch.targetAddress) {
      throw new Error('BranchResolution contains a different static branch.');
    }
    return context;
  }

  /** Marks a prediction as resolved and releases its context when correct. */
  protected resolvePending(resolution: BranchResolution): { readonly context: PendingPredictionContext; readonly correct: boolean } {
    const context = this.validateResolution(resolution);
    const correct = context.prediction.predictedTaken === resolution.actualTaken;
    context.resolved = true;
    context.mispredicted = !correct;
    if (correct) this.pending.delete(context.branch.dynamicId);
    return { context, correct };
  }

  /** Validates a misprediction recovery and every dynamic ID being squashed. */
  protected validateRecovery(recovery: PredictorRecovery): PendingPredictionContext {
    if (!recovery || typeof recovery.branchDynamicId !== 'string' || recovery.branchDynamicId.trim().length === 0 || typeof recovery.actualTaken !== 'boolean' || !Array.isArray(recovery.squashedDynamicIds)) throw new TypeError('PredictorRecovery has invalid fields.');
    if (recovery.recoveryCycle !== undefined && (!Number.isInteger(recovery.recoveryCycle) || recovery.recoveryCycle < 0)) throw new RangeError('recoveryCycle must be a non-negative integer.');
    if (recovery.squashedDynamicIds.some((id) => typeof id !== 'string' || id.length === 0)) throw new TypeError('Squashed dynamic IDs must be non-empty strings.');
    const context = this.pendingContext(recovery.branchDynamicId);
    if (!context.resolved || !context.mispredicted) throw new Error('Recovery requires a previously resolved misprediction.');
    if (context.prediction.predictedTaken === recovery.actualTaken) throw new Error('Recovery outcome matches the prediction.');
    const squashedIds = new Set(recovery.squashedDynamicIds);
    if (squashedIds.size !== recovery.squashedDynamicIds.length) throw new Error('Squashed dynamic IDs must be unique.');
    if (squashedIds.has(recovery.branchDynamicId)) throw new Error('The mispredicted branch cannot also be listed as squashed.');
    for (const dynamicId of squashedIds) {
      if (!this.pending.has(dynamicId)) throw new Error(`Squashed prediction ${dynamicId} is not pending.`);
    }
    return context;
  }

  /** Removes the mispredicted branch and all younger wrong-path contexts. */
  protected finishRecovery(recovery: PredictorRecovery): void {
    this.validateRecovery(recovery);
    const squashed = new Set(recovery.squashedDynamicIds);
    for (const dynamicId of squashed) this.pending.delete(dynamicId);
    this.pending.delete(recovery.branchDynamicId);
  }

  /** Discards an unresolved child prediction when an enclosing predictor squashes it. */
  protected discardPendingPrediction(dynamicId: string): boolean {
    const context = this.pending.get(dynamicId);
    if (!context || context.resolved) return false;
    return this.pending.delete(dynamicId);
  }

  /** Clears all pending branch contexts during a full predictor reset. */
  protected clearPending(): void { this.pending.clear(); }
  /** Returns the number of unresolved or not-yet-recovered branch contexts. */
  get pendingPredictionCount(): number { return this.pending.size; }
}