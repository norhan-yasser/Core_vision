/**
 * Branch Predictor Runner.
 *
 * Coordinates prediction, resolution, recovery, statistics, and optional
 * research-specific instruction/block input streams for one predictor.
 */
import type { IBranchPredictor } from '../core/interfaces/IBranchPredictor.js';
import { isResearchInputPredictor } from '../core/interfaces/IResearchInputPredictor.js';
import { isBlockBranchPredictor, type BlockBranchPrediction } from '../core/interfaces/IBlockBranchPredictor.js';
import type { BranchInfo } from '../core/types/BranchInfo.js';
import type { BranchPrediction } from '../core/types/BranchPrediction.js';
import type { BranchResolution } from '../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../core/types/PredictorRecovery.js';
import type { FetchBlockInputEvent, PredictorInputEvent, PredictorInputFeature } from '../core/types/PredictorInput.js';
import type { NonConditionalControlFlowKind } from '../core/types/ControlFlowEvent.js';
import { BRANCH_ONLY_INPUTS, getInputFeaturesForEvent, validatePredictorInputEvent } from '../core/types/PredictorInput.js';
import { assertPredictorInputProfile } from '../registry/PredictorInputProfile.js';
import { PredictorStatsTracker } from './PredictorStatsTracker.js';

export interface BranchPredictorRunnerOptions {
  /** Signals that the selected trace adapter can actually supply. */
  readonly availableInputs?: readonly PredictorInputFeature[];
}

type NonConditionalInputEvent = Extract<
  PredictorInputEvent,
  { readonly kind: 'unconditional-branch' | 'control-flow' }
>;

/** Preserve direct/indirect/return distinctions used by history-based designs. */
function getNonConditionalControlFlowKind(event: NonConditionalInputEvent): NonConditionalControlFlowKind {
  if (event.kind === 'control-flow' && event.operation === 'return') return 'return';
  if (event.transferKind === 'return') return 'return';
  if (
    (event.kind === 'control-flow' && event.operation === 'indirect-jump')
    || event.transferKind === 'indirect-jump'
    || event.transferKind === 'indirect-call'
  ) return 'indirect';
  if (event.kind === 'unconditional-branch' && event.transferKind === undefined) {
    // The input contract permits opcode inference when the adapter does not
    // supply an explicit transfer class. JR/JALR are MIPS indirect transfers;
    // both must take the source's indirect/return IMLI reset path.
    const opcode = event.opcode.trim().toUpperCase().split(/[\s,]/, 1)[0];
    if (opcode === 'JR' || opcode === 'JALR') return 'indirect';
  }
  return 'direct';
}

/**
 * Manages one predictor instance across predict, resolve, recovery and reset.
 * The default remains backward-compatible with a branch-only simulator.
 */
export class BranchPredictorRunner {
  readonly predictor: IBranchPredictor;
  readonly stats = new PredictorStatsTracker();
  readonly availableInputs: readonly PredictorInputFeature[];
  private readonly pending = new Map<string, { branch: BranchInfo; prediction: BranchPrediction; resolved: boolean; actualTaken?: boolean }>();
  private lastInputSequence = -1;

  /** Creates a runner and rejects traces missing a predictor's required signals. */
  constructor(predictor: IBranchPredictor, options: BranchPredictorRunnerOptions = {}) {
    this.predictor = predictor;
    this.availableInputs = options.availableInputs ?? BRANCH_ONLY_INPUTS;
    assertPredictorInputProfile(predictor.metadata, this.availableInputs);

    const richInputs = (predictor.metadata.requiredInputs ?? BRANCH_ONLY_INPUTS)
      .filter((input) => !BRANCH_ONLY_INPUTS.includes(input));
    const blockPayloadInputs: readonly PredictorInputFeature[] = [
      'fetch-blocks', 'branch-rank', 'in-flight-window', 'previous-block-identity',
      'instruction-stream', 'cycle-timing', 'global-history', 'local-history',
      'path-history', 'speculative-recovery',
    ];
    const requiresEventConsumer = richInputs.some((input) => !blockPayloadInputs.includes(input));
    if (richInputs.includes('fetch-blocks') && !isBlockBranchPredictor(predictor)) {
      throw new Error(`Predictor "${predictor.metadata.id}" requires fetch-block input but does not implement predictBlock(block).`);
    }
    if (requiresEventConsumer && !isResearchInputPredictor(predictor)) {
      throw new Error(
        `Predictor "${predictor.metadata.id}" declares rich simulator inputs but does not implement consumeInput(event).`,
      );
    }
  }

  /** Delivers one decoded instruction, memory, control-flow, fetch or timing event. */
  feedInput(event: PredictorInputEvent): void {
    validatePredictorInputEvent(event);
    if (event.sequence <= this.lastInputSequence) {
      throw new RangeError(`Input event sequence must be strictly increasing; received ${event.sequence} after ${this.lastInputSequence}.`);
    }
    const suppliedFeatures = getInputFeaturesForEvent(event);
    const unavailable = suppliedFeatures.filter((feature) => !this.availableInputs.includes(feature));
    if (unavailable.length > 0) {
      throw new Error(`The configured trace profile does not provide: ${unavailable.join(', ')}.`);
    }
    let consumed = false;

    // Predictors with a research-input adapter receive the original event.
    // A predictor may also implement the narrower control-flow side channel;
    // committed-path filtering for that side channel happens below. The
    // research adapter remains responsible for interpreting its own event.
    if (isResearchInputPredictor(this.predictor)) {
      this.predictor.consumeInput(event);
      consumed = true;
    }

    if (event.kind === 'unconditional-branch' && this.predictor.observeControlFlow) {
      // Wrong-path unconditional transfers must not enter architectural path
      // histories. The input event is still consumed and sequenced so the host
      // can send a single ordered stream containing both paths.
      if (event.committedPath !== false) {
        this.predictor.observeControlFlow({
          dynamicId: `runner:unconditional:${event.sequence}:${event.pc >>> 0}`,
          pc: event.pc,
          nextAddress: event.targetAddress,
          kind: getNonConditionalControlFlowKind(event),
        });
      }
      consumed = true;
    } else if (event.kind === 'control-flow' && this.predictor.observeControlFlow) {
      // Calls/returns/indirect jumps use the same committed-path contract.
      if (event.committedPath !== false) {
        this.predictor.observeControlFlow({
          dynamicId: `runner:control-flow:${event.sequence}:${event.pc >>> 0}:${event.operation}`,
          pc: event.pc,
          nextAddress: event.targetAddress,
          kind: getNonConditionalControlFlowKind(event),
        });
      }
      consumed = true;
    }

    if (!consumed) {
      throw new Error(`Predictor "${this.predictor.metadata.id}" does not consume this research input event.`);
    }
    this.lastInputSequence = event.sequence;
  }

  /** Predicts a single branch and stores the result until it is resolved or squashed. */
  predict(branch: BranchInfo): BranchPrediction {
    if (this.pending.has(branch.dynamicId)) throw new Error(`Runner already has dynamicId ${branch.dynamicId}.`);
    const prediction = this.predictor.predict(branch);
    if (prediction.dynamicId !== branch.dynamicId) {
      throw new Error('Predictor returned a prediction for a different dynamic branch ID.');
    }
    this.pending.set(branch.dynamicId, { branch, prediction, resolved: false });
    this.stats.recordPrediction();
    return prediction;
  }

  /**
   * Runs a block-level predictor using the conditional-branch rank within one
   * fetch block. The returned results must cover every conditional branch once.
   */
  predictBlock(block: FetchBlockInputEvent): readonly BlockBranchPrediction[] {
    if (!this.availableInputs.includes('fetch-blocks')) {
      throw new Error('The configured trace profile does not provide fetch-blocks.');
    }
    if (!isBlockBranchPredictor(this.predictor)) {
      throw new Error(`Predictor "${this.predictor.metadata.id}" does not implement block prediction.`);
    }

    validatePredictorInputEvent(block);
    for (const instruction of block.instructions) {
      const unavailable = getInputFeaturesForEvent(instruction).filter((feature) => !this.availableInputs.includes(feature));
      if (unavailable.length > 0) {
        throw new Error(`The configured trace profile does not provide: ${unavailable.join(', ')}.`);
      }
    }
    const results = this.predictor.predictBlock(block);
    if (results.length !== block.conditionalBranches.length) {
      throw new Error('Block predictor must return exactly one prediction for each conditional branch in the block.');
    }

    const expectedRankById = new Map(block.conditionalBranches.map((branch, index) => [branch.dynamicId, index + 1]));
    const expectedIds = new Set(expectedRankById.keys());
    const sourceBranchById = new Map(block.conditionalBranches.map((branch) => [branch.dynamicId, branch]));
    const seenIds = new Set<string>();
    for (const result of results) {
      if (!expectedIds.has(result.branch.dynamicId) || seenIds.has(result.branch.dynamicId)) {
        throw new Error(`Block predictor returned an unknown or duplicate dynamic ID: ${result.branch.dynamicId}.`);
      }
      if (result.prediction.dynamicId !== result.branch.dynamicId) {
        throw new Error(`Block predictor returned a mismatched prediction ID for ${result.branch.dynamicId}.`);
      }
      const expectedRank = expectedRankById.get(result.branch.dynamicId);
      if (result.rank !== expectedRank) {
        throw new Error(`Predictor returned rank ${result.rank} for ${result.branch.dynamicId}; expected one-based rank ${expectedRank}.`);
      }
      const sourceBranch = sourceBranchById.get(result.branch.dynamicId)!;
      if (result.branch.pc !== sourceBranch.pc || result.branch.opcode !== sourceBranch.opcode || result.branch.targetAddress !== sourceBranch.targetAddress) {
        throw new Error(`Block predictor changed the static branch fields for ${result.branch.dynamicId}.`);
      }
      if (this.pending.has(result.branch.dynamicId)) {
        throw new Error(`Runner already has dynamicId ${result.branch.dynamicId}.`);
      }
      seenIds.add(result.branch.dynamicId);
    }

    for (const result of results) {
      this.pending.set(result.branch.dynamicId, { branch: result.branch, prediction: result.prediction, resolved: false });
      this.stats.recordPrediction();
    }
    return results;
  }

  /** Trains the predictor and records the correctness of a resolved branch. */
  update(resolution: BranchResolution): void {
    const pending = this.pending.get(resolution.branch.dynamicId);
    if (!pending) throw new Error(`Runner has no pending branch ${resolution.branch.dynamicId}.`);
    if (pending.resolved) throw new Error(`Branch ${resolution.branch.dynamicId} has already been resolved.`);
    if (pending.prediction.predictedTaken !== resolution.prediction.predictedTaken) throw new Error('Resolution prediction does not match runner state.');
    if (resolution.prediction.dynamicId !== resolution.branch.dynamicId) throw new Error('Resolution prediction dynamicId does not match its branch.');
    if (
      pending.branch.pc !== resolution.branch.pc
      || pending.branch.opcode !== resolution.branch.opcode
      || pending.branch.targetAddress !== resolution.branch.targetAddress
    ) {
      throw new Error(`Resolved branch ${resolution.branch.dynamicId} does not match the original prediction request.`);
    }
    if (!Number.isSafeInteger(resolution.resolutionCycle) || resolution.resolutionCycle < 0) {
      throw new RangeError('resolutionCycle must be a non-negative safe integer.');
    }
    this.predictor.update(resolution);
    const correct = pending.prediction.predictedTaken === resolution.actualTaken;
    pending.resolved = true;
    pending.actualTaken = resolution.actualTaken;
    this.stats.recordResolution(pending.branch.pc, correct);
    if (correct) this.pending.delete(resolution.branch.dynamicId);
  }

  /** Recovers after a misprediction and removes the supplied wrong-path IDs. */
  recover(recovery: PredictorRecovery): void {
    const mispredicted = this.pending.get(recovery.branchDynamicId);
    if (!mispredicted) throw new Error(`Runner has no recoverable branch ${recovery.branchDynamicId}.`);
    if (!mispredicted.resolved) throw new Error(`Branch ${recovery.branchDynamicId} must be resolved before recovery.`);
    if (mispredicted.prediction.predictedTaken === mispredicted.actualTaken) {
      throw new Error(`Branch ${recovery.branchDynamicId} was correctly predicted and cannot be recovered.`);
    }
    if (recovery.actualTaken !== mispredicted.actualTaken) {
      throw new Error(`Recovery outcome does not match the resolved outcome for ${recovery.branchDynamicId}.`);
    }
    if (!Array.isArray(recovery.squashedDynamicIds)) throw new TypeError('squashedDynamicIds must be an array.');
    if (recovery.squashedDynamicIds.includes(recovery.branchDynamicId)) throw new Error('The mispredicted branch cannot be listed as a squashed younger branch.');
    if (new Set(recovery.squashedDynamicIds).size !== recovery.squashedDynamicIds.length) throw new Error('Squashed dynamic IDs must be unique.');
    for (const id of recovery.squashedDynamicIds) {
      if (!this.pending.has(id)) throw new Error(`Runner has no pending squashed branch ${id}.`);
    }
    this.predictor.recover(recovery);
    this.pending.delete(recovery.branchDynamicId);
    for (const id of recovery.squashedDynamicIds) this.pending.delete(id);
    this.stats.recordSquashed(recovery.squashedDynamicIds.length);
  }

  /** Resets predictor state, pending branches and collected statistics. */
  reset(): void { this.predictor.reset(); this.pending.clear(); this.stats.reset(); this.lastInputSequence = -1; }
  get pendingCount(): number { return this.pending.size; }
}
