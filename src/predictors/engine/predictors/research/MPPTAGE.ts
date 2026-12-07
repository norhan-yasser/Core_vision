/**
 * MPP-TAGE — Submission 53's MPP core and outer combine layer, driven by the
 * source-port of the submission's 64-KiB CBP-2016 TAGE-SC-L child.
 *
 * The combined predictor is intentionally still marked educational/unverified.
 * Its phased callbacks and parent-owned recovery checkpoints cover bounded
 * in-order FIFO retirement and deterministic wrong-path squash/replay, but do
 * not claim arbitrary out-of-order retirement or complete paper-level fidelity.
 */
import { AbstractBranchPredictor, type PendingPredictionContext } from '../../core/base/AbstractBranchPredictor.js';
import type { IResearchInputPredictor } from '../../core/interfaces/IResearchInputPredictor.js';
import type { BranchInfo } from '../../core/types/BranchInfo.js';
import { getMips32FallThroughAddress } from '../../core/types/BranchInfo.js';
import type { BranchPrediction } from '../../core/types/BranchPrediction.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import type {
  BranchPredictionContextInputEvent,
  MPPTrainingContextInputEvent,
  PredictorInputEvent,
  UnconditionalTransferKind,
} from '../../core/types/PredictorInput.js';
import {
  MPP,
  type MPPHistoryUpdatePhaseContext,
  type MPPRecoveryStateSnapshot,
  type MPPResolutionUpdatePhaseContext,
} from '../neural/MPP.js';
import {
  CBP2016TAGESCL64KBPredictor,
  type CBP2016TAGESCL64KBPredictorPrediction,
  type CBP2016TAGESCL64KBPredictorRecoveryCheckpoint,
} from '../tage/base/CBP2016TAGESCL64KBPredictor.js';
import {
  MPPCombiner,
  type MPPCombinerLookupResult,
  type MPPCombinerRecoverySnapshot,
} from './MPPCombiner.js';

export const MPP_TAGE_METADATA: PredictorMetadata = {
  id: 'mpp-tage',
  displayName: 'MPP-TAGE',
  family: 'tage',
  description: 'Submission 53 MPP and outer combiner driven by the 64-KiB author-profile TAGE-SC-L port; bounded FIFO callbacks and checkpointed wrong-path squash/replay are tested, while arbitrary out-of-order execution remains unverified.',
  implementationStatus: 'educational',
  enabled: true,
  defaultConfig: {},
  configSchema: [],
  capabilities: [
    'submission-53-mpp-core',
    'submission-53-64kb-tage-sc-l',
    'source-derived-24-state-combiner',
    'source-derived-one-sided-bloom-filters',
    'source-derived-low-confidence-throttle',
    'author-shared-tage-rng',
    'nonconditional-path-history-tracking',
    'serial-author-callback-composition',
    'phased-history-and-resolution-callbacks',
    'pipeline-recovery-cancellation',
    'checkpointed-squash-replay-recovery',
  ],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-opcode', 'branch-target', 'branch-outcome'],
  optionalInputs: ['unconditional-branch-outcome', 'call-stack'],
  researchFidelity: 'unverified',
  researchEvidence: [
    {
      sourceKind: 'author-implementation',
      result: 'partial-match',
      url: 'https://ericrotenberg.wordpress.ncsu.edu/files/2025/06/cbp2025-final53-Jimenez.pdf',
      revision: 'submission_53-Jimenez.zip: mpp/mpp.h, mpp/combine.h, and cbp2016_tage_sc_l.h',
      details: 'The MPP core, outer combiner, and 64-KiB author-profile TAGE-SC-L are composed in the TypeScript predictor. The real get_combine() callback stream matches the pinned Submission 53 implementation across predictions and every compared child/wrapper state category for 128-event mixed traces at bounded FIFO depths 1, 2, 4, 8, 16, 32, and 64; dedicated 512-event traces cover Loop takeover and the seven-branch low-confidence throttle. Nonconditional direct/indirect jumps, direct/indirect calls, and returns are forwarded through both author-equivalent history consumers; the coupled mixed-control-flow comparison matches all compared state categories for 512 events at FIFO depths 1 and 8 (plus the shorter 128-event regression in the final suite). The TAGE-SC-L geometry/history, TAGE lookup/training, SC, Loop, and integrated child layers also pass their recorded author-state differentials. Host recovery restores a post-history checkpoint for a mispredicted branch, replays its retirement callback once, and drops all younger wrong-path state; the recovery matrix matches clean-path controls across checkpoint timings and squash widths. This recovery protocol is project-defined and does not establish arbitrary out-of-order retirement, CBP-6 accuracy, or whole-system paper/hardware fidelity.',
    },
    {
      sourceKind: 'published-paper',
      result: 'partial-match',
      url: 'https://ericrotenberg.wordpress.ncsu.edu/files/2025/06/cbp2025-final53-Jimenez.pdf',
      details: 'The predictor uses the Submission 53 MPP profile and the author-supplied TAGE-SC-L/combiner design. Whole-system paper and artifact fidelity is not yet established.',
    },
  ],
  paperReference: 'Daniel A. Jiménez, Multiperspective Perceptron Predictor, CBP-6 2025, Submission 53.',
  paper: {
    title: 'Multiperspective Perceptron Predictor',
    authors: ['Daniel A. Jiménez'],
    venue: '6th Championship Branch Prediction (CBP-6), co-located with ISCA 2025',
    year: 2025,
    url: 'https://ericrotenberg.wordpress.ncsu.edu/files/2025/06/cbp2025-final53-Jimenez.pdf',
    artifactUrl: 'https://ericrotenberg.wordpress.ncsu.edu/files/2025/06/cbp2025-final53-Jimenez.pdf',
    version: 'CBP-2025 Submission 53; bounded FIFO author-reference integration differentials pass, unrestricted research fidelity remains unverified',
  },
  limitations: [
    'The 64-KiB TAGE-SC-L child is now the Submission 53 author-profile port rather than the previous compact project TAGE/SC/loop proxy.',
    'The MPP core and outer combine layer are composed using their source-defined prediction, filtering, confidence, and training contexts. The combined get_combine() wrapper now passes bounded FIFO in-flight author-reference differentials over all compared child and wrapper mutable state; unrestricted scheduling remains unverified.',
    'The optional historyUpdate()/resolveUpdate() callbacks separate author speculative history/spec_update from retirement-time training. Bounded FIFO callbacks, loop takeover, the low-confidence throttle, and nonconditional TrackOtherInst()/nonconditional_history_update() control-flow events are differentially covered against the pinned Submission 53 harness.',
    'Recovery captures a complete mutable checkpoint after the mispredicted branch history update. After the normal retirement callback, recover() restores that checkpoint, replays the retiring branch update once, and discards all younger wrong-path predictions, including branches that already advanced speculative histories. This protocol requires in-order FIFO retirement and a complete younger squash list; arbitrary out-of-order retirement is not supported.',
    'No CBP-2025 accuracy, MPKI, latency, energy, or physical hardware-budget result is claimed for this integrated predictor.',
  ],
};

interface HybridRecoveryCheckpoint {
  readonly tageScl: CBP2016TAGESCL64KBPredictorRecoveryCheckpoint;
  readonly mpp: MPPRecoveryStateSnapshot;
  readonly mppPendingContext: PendingPredictionContext;
  readonly combiner: MPPCombinerRecoverySnapshot;
}

interface HybridState {
  readonly tageScl: CBP2016TAGESCL64KBPredictorPrediction;
  readonly mppPrediction: BranchPrediction;
  readonly combined: MPPCombinerLookupResult;
  readonly sequence: number;
  historyUpdated: boolean;
  recoveryCheckpoint?: HybridRecoveryCheckpoint;
  resolutionForRecovery?: BranchResolution;
}

function getTageConfidence(
  prediction: CBP2016TAGESCL64KBPredictorPrediction,
): BranchPredictionContextInputEvent['tageConfidence'] {
  if (prediction.highConfidence) return 'high';
  if (prediction.mediumConfidence) return 'medium';
  if (prediction.lowConfidence) return 'low';
  return 'none';
}

function getCombinedConfidence(combined: MPPCombinerLookupResult): number {
  if (combined.oneSidedFilter) return 0.98;
  if (combined.baseSum === undefined || combined.adaptiveBias === undefined) return 1;
  return Math.min(1, Math.abs(combined.baseSum + combined.adaptiveBias) / 200);
}

function inferUnconditionalTransferKind(opcode: string): UnconditionalTransferKind {
  const normalized = opcode.trim().toUpperCase();
  if (normalized === 'JAL' || normalized === 'BAL' || normalized === 'CALL') return 'direct-call';
  if (normalized === 'JALR' || normalized === 'CALLR') return 'indirect-call';
  if (normalized === 'JR' || normalized === 'JRX') return 'indirect-jump';
  if (normalized === 'RET' || normalized === 'RETURN') return 'return';
  return 'direct-jump';
}

function isIndirectTransfer(kind: UnconditionalTransferKind): boolean {
  return kind === 'indirect-jump' || kind === 'indirect-call' || kind === 'return';
}

/**
 * Source-derived Submission 53 MPP-TAGE composition.
 *
 * `historyUpdate()` mirrors the author's speculative history/spec_update
 * callback, while `resolveUpdate()` mirrors retirement-time update(). `update()`
 * remains a serial convenience wrapper for callers that resolve immediately.
 */
export class MPPTAGE extends AbstractBranchPredictor implements IResearchInputPredictor {
  private readonly tageScl = new CBP2016TAGESCL64KBPredictor();
  private readonly mpp = new MPP();
  private readonly combiner = new MPPCombiner();
  private mppInputSequence = 0;
  private predictionSequence = 0;

  constructor(_config: Readonly<Record<string, unknown>> = {}) {
    super(MPP_TAGE_METADATA);
  }

  /**
   * Forward non-conditional control-flow into both Submission 53 history
   * consumers: MPP's path/PC perspectives and TAGE-SC-L's path-folded history.
   * Wrong-path events are excluded from both exactly as in spec_update().
   */
  consumeInput(event: PredictorInputEvent): void {
    if (event.kind === 'unconditional-branch' && event.committedPath !== false) {
      const transferKind = event.transferKind ?? inferUnconditionalTransferKind(event.opcode);
      this.tageScl.trackOtherInst(event.pc, event.targetAddress, isIndirectTransfer(transferKind));
    } else if (event.kind === 'control-flow' && event.committedPath !== false) {
      const transferKind = event.transferKind
        ?? (event.operation === 'return' ? 'return'
          : event.operation === 'indirect-jump' ? 'indirect-jump'
            : 'direct-call');
      this.tageScl.trackOtherInst(event.pc, event.targetAddress, isIndirectTransfer(transferKind));
    }
    this.mpp.consumeInput({ ...event, sequence: ++this.mppInputSequence } as PredictorInputEvent);
  }

  predict(branch: BranchInfo): BranchPrediction {
    this.validatePredictionRequest(branch);
    // A checkpoint is only needed once a younger dynamic branch exists. Delay
    // the large state copy until that moment; serial/no-younger paths need none.
    this.captureLazyOlderBranchCheckpoints();

    const tageScl = this.tageScl.predict(branch.dynamicId, branch.pc);
    this.feedMpp({
      kind: 'branch-prediction-context',
      dynamicId: branch.dynamicId,
      tagePrediction: tageScl.predictedTaken,
      tageConfidence: getTageConfidence(tageScl),
    });

    const mppPrediction = this.mpp.predict(branch);
    const mppScore = Number(mppPrediction.debugInfo?.score ?? 0);
    const combined = this.combiner.predict({
      dynamicId: branch.dynamicId,
      pc: branch.pc >>> 0,
      tageConfidenceWord: tageScl.confidenceWord,
      mppScore,
    });

    const state: HybridState = {
      tageScl, mppPrediction, combined, historyUpdated: false,
      sequence: ++this.predictionSequence,
    };
    return this.issuePrediction(branch, combined.predictedTaken, {
      confidence: getCombinedConfidence(combined),
      state,
      debugInfo: {
        algorithm: 'MPP-TAGE-Submission-53',
        mppProfile: 'submission-53-tuned_spv',
        mppScore,
        mppRawPrediction: mppPrediction.predictedTaken,
        mppTheta: this.mpp.diagnostics.theta,
        mppTableIndices: mppPrediction.debugInfo?.tableIndices,
        tageSclPrediction: tageScl.predictedTaken,
        tageOnlyPrediction: tageScl.tagePrediction,
        tageSclConfidenceWord: tageScl.confidenceWord >>> 0,
        tageSclLsum: tageScl.lsum,
        tageConfidenceClass: getTageConfidence(tageScl),
        tageHitBank: tageScl.hitBank,
        tageAlternateBank: tageScl.alternateBank,
        loopPrediction: tageScl.loopPrediction,
        loopValid: tageScl.loopValid,
        loopSelected: tageScl.selectedByLoop,
        combinerState: combined.combinerIndex,
        combinerSlope: combined.slope,
        combinerTunedBias: combined.tunedBias,
        combinerAdaptiveBias: combined.adaptiveBias,
        combinerBaseSum: combined.baseSum,
        oneSidedBranchFilter: combined.oneSidedFilter,
        coldStartPolicy: combined.coldStart,
        combinerStateDigest: this.combiner.stateDigest(),
        wholePredictorResearchFidelity: 'unverified-combined-lifecycle',
      },
    });
  }

  /** Apply the source history_update/spec_update phase when the outcome is known. */
  historyUpdate(resolution: BranchResolution): void {
    const context = this.validateResolution(resolution);
    const state = context.state as HybridState;
    if (state.historyUpdated) {
      throw new Error(`MPP-TAGE historyUpdate already applied for ${resolution.branch.dynamicId}.`);
    }

    const { branch, actualTaken } = resolution;
    const nextPc = actualTaken
      ? branch.targetAddress
      : (branch.fallThroughAddress ?? getMips32FallThroughAddress(branch.pc));

    this.tageScl.historyUpdate(branch.dynamicId, state.combined.predictedTaken, actualTaken, nextPc);
    const speculative = this.combiner.specUpdate(branch.dynamicId);
    const mppPhase: MPPHistoryUpdatePhaseContext = {
      overallPrediction: state.combined.predictedTaken,
      filtered: speculative.filtered,
      speculativeUpdateEnabled: speculative.speculativeUpdateEnabled,
    };
    this.mpp.historyUpdatePhase({ ...resolution, prediction: state.mppPrediction }, mppPhase);
    state.historyUpdated = true;
    // If younger branches were already fetched, capture this exact post-history
    // state now. Otherwise the first later predict() captures it lazily before
    // that younger lookup can mutate any child state.
    if (this.hasPendingYoungerPrediction(state.sequence)) {
      state.recoveryCheckpoint = this.captureRecoveryCheckpoint(branch.dynamicId);
    }
  }

  /** Apply the source table/combiner update phase when the branch retires. */
  resolveUpdate(resolution: BranchResolution): void {
    const context = this.validateResolution(resolution);
    const state = context.state as HybridState;
    if (!state.historyUpdated) {
      throw new Error(`MPP-TAGE resolveUpdate for ${resolution.branch.dynamicId} requires historyUpdate first.`);
    }

    state.resolutionForRecovery = {
      branch: context.branch,
      prediction: context.prediction,
      actualTaken: resolution.actualTaken,
      resolutionCycle: resolution.resolutionCycle,
    };
    this.applyResolutionUpdate(state, resolution);
    this.resolvePending(resolution);
  }

  private hasPendingYoungerPrediction(sequence: number): boolean {
    return this.pendingContextsSnapshot().some((pending) => {
      const state = pending.state as HybridState;
      return state.sequence > sequence;
    });
  }

  private captureRecoveryCheckpoint(dynamicId: string): HybridRecoveryCheckpoint {
    return {
      tageScl: this.tageScl.captureRecoveryCheckpoint(),
      mpp: this.mpp.captureRecoveryState(),
      mppPendingContext: this.mpp.captureRecoveryPendingContext(dynamicId),
      combiner: this.combiner.captureRecoverySnapshot(),
    };
  }

  /** Capture checkpoints only when a new younger prediction first exists. */
  private captureLazyOlderBranchCheckpoints(): void {
    for (const pending of this.pendingContextsSnapshot()) {
      if (pending.resolved) continue;
      const state = pending.state as HybridState;
      if (state.historyUpdated && !state.recoveryCheckpoint) {
        state.recoveryCheckpoint = this.captureRecoveryCheckpoint(pending.branch.dynamicId);
      }
    }
  }

  /** Re-run one branch's retirement callback after restoring its post-history checkpoint. */
  private applyResolutionUpdate(state: HybridState, resolution: BranchResolution): void {
    const { branch, actualTaken } = resolution;
    const nextPc = actualTaken
      ? branch.targetAddress
      : (branch.fallThroughAddress ?? getMips32FallThroughAddress(branch.pc));

    this.tageScl.update(branch.dynamicId, actualTaken, nextPc);
    const combinedResolution = this.combiner.resolve(branch.dynamicId, actualTaken);
    const mppPhase: MPPResolutionUpdatePhaseContext = {
      resolutionTrainingAllowed: combinedResolution.trainingContext.resolutionTrainingAllowed,
      resolutionSpeculativeUpdateEnabled: combinedResolution.trainingContext.resolutionSpeculativeUpdateEnabled,
    };
    this.mpp.resolveUpdatePhase({ ...resolution, prediction: state.mppPrediction }, mppPhase);

    // If the outer combined direction was correct, an independently-wrong raw
    // MPP token is no longer needed. For an outer misprediction keep it until
    // recovery restores/replays the parent callback checkpoint.
    if (state.combined.predictedTaken === actualTaken
      && state.mppPrediction.predictedTaken !== actualTaken) {
      this.mpp.discardPredictionState(branch.dynamicId);
    }
  }

  /** Serial compatibility wrapper: source history callback followed by retirement callback. */
  update(resolution: BranchResolution): void {
    const context = this.validateResolution(resolution);
    const state = context.state as HybridState;
    if (!state.historyUpdated) this.historyUpdate(resolution);
    this.resolveUpdate(resolution);
  }

  recover(recovery: PredictorRecovery): void {
    const context = this.validateRecovery(recovery);
    this.recoverCore(context, recovery);
    this.finishRecovery(recovery);
  }

  private recoverCore(context: PendingPredictionContext, recovery: PredictorRecovery): void {
    const recoveredState = context.state as HybridState;
    const checkpoint = recoveredState.recoveryCheckpoint;
    const resolution = recoveredState.resolutionForRecovery;
    if (!resolution) {
      throw new Error(`MPP-TAGE recovery for ${recovery.branchDynamicId} requires its original resolution callback.`);
    }

    const squashedIds = new Set(recovery.squashedDynamicIds);
    for (const dynamicId of recovery.squashedDynamicIds) {
      const item = this.pendingContext(dynamicId).state as HybridState;
      if (item.sequence <= recoveredState.sequence) {
        throw new Error(`Cannot squash non-younger prediction ${dynamicId} during recovery of ${recovery.branchDynamicId}.`);
      }
    }
    const pendingContexts = this.pendingContextsSnapshot();
    for (const pending of pendingContexts) {
      const pendingState = pending.state as HybridState;
      if (pending.branch.dynamicId === recovery.branchDynamicId) continue;
      if (pendingState.sequence < recoveredState.sequence) {
        throw new Error(`Cannot recover ${recovery.branchDynamicId} while older prediction ${pending.branch.dynamicId} is still pending.`);
      }
      if (pendingState.sequence > recoveredState.sequence && !squashedIds.has(pending.branch.dynamicId)) {
        throw new Error(`Recovery of ${recovery.branchDynamicId} must squash every younger pending prediction; missing ${pending.branch.dynamicId}.`);
      }
    }

    // Without a checkpoint there was no younger prediction at any point
    // between this branch's historyUpdate and recovery. This is the common
    // serial path and needs only child-token cleanup, not a table copy/replay.
    if (!checkpoint) {
      if (recovery.squashedDynamicIds.length > 0) {
        throw new Error(`MPP-TAGE recovery for ${recovery.branchDynamicId} is missing a younger-state checkpoint.`);
      }
      this.mpp.discardPredictionState(recovery.branchDynamicId);
      return;
    }

    // The first resolveUpdate may already have trained the branch and some
    // younger callbacks may have advanced histories/training. Restore the
    // branch's post-history state, then replay this branch's retirement once.
    this.tageScl.restoreRecoveryCheckpoint(checkpoint.tageScl);
    this.combiner.restoreRecoverySnapshot(checkpoint.combiner);
    this.mpp.restoreRecoveryState(checkpoint.mpp);
    this.mpp.restoreRecoveryPendingContext(checkpoint.mppPendingContext);
    this.applyResolutionUpdate(recoveredState, resolution);

    // Child contexts on the wrong path are bookkeeping only after rollback;
    // remove them whether or not their original child resolve callback ran.
    for (const dynamicId of recovery.squashedDynamicIds) {
      this.tageScl.discardPending(dynamicId);
      this.combiner.discardPending(dynamicId);
      this.mpp.discardPredictionState(dynamicId);
    }
    this.mpp.discardPredictionState(recovery.branchDynamicId);
  }

  reset(): void {
    this.tageScl.reset();
    this.mpp.reset();
    this.combiner.reset();
    this.mppInputSequence = 0;
    this.predictionSequence = 0;
    this.clearPending();
  }

  get diagnostics(): Readonly<Record<string, unknown>> {
    return Object.freeze({
      pendingPredictions: this.pendingPredictionCount,
      mpp: this.mpp.diagnostics,
      mppStateDigest: this.mpp.stateDigest(),
      combiner: this.combiner.diagnostics,
      tageScl: this.tageScl.snapshot(),
      lastTageSclPrediction: this.tageScl.lastDiagnostics,
    });
  }

  private feedMpp(
    event: Omit<BranchPredictionContextInputEvent, 'sequence'>
      | Omit<MPPTrainingContextInputEvent, 'sequence'>,
  ): void {
    this.mpp.consumeInput({ ...event, sequence: ++this.mppInputSequence } as PredictorInputEvent);
  }
}
