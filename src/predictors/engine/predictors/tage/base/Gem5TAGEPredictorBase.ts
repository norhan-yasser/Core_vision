/** Shared exact gem5 TAGE / L-TAGE profile implementation. */

import { GlobalHistoryPredictor } from '../../dynamic/base/GlobalHistoryPredictor.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { PredictorInputEvent } from '../../../core/types/PredictorInput.js';
import type { NonConditionalControlFlowEvent } from '../../../core/types/ControlFlowEvent.js';
import { validateConfigNumber } from '../../../utils/Validation.js';
import {
  GEM5_L_TAGE_PROFILE,
  GEM5_TAGE_PROFILE,
  Gem5TAGECore,
  type Gem5TAGEBranchState,
  type Gem5TAGEProfile,
} from './Gem5TAGECore.js';
import { Gem5LoopPredictor, type Gem5LoopToken } from './Gem5LoopPredictor.js';

interface Gem5TAGEPendingState {
  readonly tage: Gem5TAGEBranchState;
  readonly loop?: Gem5LoopToken;
  readonly selectedPrediction: boolean;
}

/**
 * Handles the engine's speculative checkpoint/recovery contract while using
 * the exact pinned gem5 TAGEBase and default LoopPredictor state transitions.
 */
export class Gem5TAGEPredictorBase extends GlobalHistoryPredictor {
  private readonly core: Gem5TAGECore;
  private readonly loop?: Gem5LoopPredictor;
  private readonly profile: Gem5TAGEProfile;
  private lastTageUnconditionalSequence = -1;
  private readonly observedControlFlow = new Set<string>();

  constructor(
    metadata: PredictorMetadata,
    config: Readonly<Record<string, unknown>> = {},
    withLoop = false,
  ) {
    super(metadata, config);
    this.profile = withLoop ? GEM5_L_TAGE_PROFILE : GEM5_TAGE_PROFILE;
    const instShiftAmt = validateConfigNumber(config, 'instShiftAmt', 2, 0, 2);
    const randomSeed = validateConfigNumber(config, 'randomSeed', 0x6d2b79f5, 0, 0xffff_ffff);
    this.core = new Gem5TAGECore(this.profile, instShiftAmt, randomSeed);
    if (withLoop) {
      const loopSeed = validateConfigNumber(config, 'loopRandomSeed', 0x9e3779b9, 0, 0xffff_ffff);
      this.loop = new Gem5LoopPredictor(instShiftAmt, loopSeed);
    }
  }

  protected predictCore(branch: BranchInfo, history: bigint) {
    const tage = this.core.predict(branch);
    let prediction = tage.prediction;
    let loopToken: Gem5LoopToken | undefined;
    if (this.loop) {
      const loop = this.loop.predict(branch.pc, tage.prediction);
      prediction = loop.prediction;
      loopToken = loop.token;
    }

    // gem5 speculatively appends the final direction after TAGE/loop selection.
    this.core.advanceHistory(branch.pc, prediction, history);
    const state: Gem5TAGEPendingState = {
      tage: tage.state,
      ...(loopToken ? { loop: { ...loopToken, finalPrediction: prediction } } : {}),
      selectedPrediction: prediction,
    };

    return {
      taken: prediction,
      confidence: this.confidence(tage.state, prediction),
      state,
      debugInfo: {
        ...tage.debugInfo,
        algorithm: this.profile.name,
        profile: this.profile.name === 'tage' ? 'gem5-TAGE-default-MIPS32' : 'gem5-L-TAGE-default-MIPS32',
        finalPrediction: prediction,
        ...(this.loop ? {
          loopPrediction: loopToken?.loopPrediction ?? false,
          loopPredictionValid: loopToken?.predictionValid ?? false,
          loopOverrideEnabled: (this.loop.getDiagnostics().loopUseCounter as number) >= 0,
          loop: this.loop.getDiagnostics(),
        } : {}),
      },
    };
  }

  protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
    const state = context.state as Gem5TAGEPendingState;
    // LTAGE::update trains the loop predictor before the shared TAGE tables.
    if (this.loop && state.loop) {
      this.loop.update(
        context.branch.pc,
        resolution.actualTaken,
        state.tage.tagePrediction,
        state.loop,
      );
    }
    this.core.update(state.tage, resolution.actualTaken);
  }

  protected override recoverCore(context: PendingPredictionContext, recovery: PredictorRecovery): void {
    const state = context.state as Gem5TAGEPendingState;
    if (typeof context.checkpoint !== 'bigint') {
      throw new Error('Missing gem5 TAGE global-history checkpoint.');
    }
    this.core.recover(
      state.tage,
      context.branch.pc,
      recovery.actualTaken,
      context.checkpoint,
    );
  }

  /**
   * Optional non-conditional transfer input. It contributes Taken to GHR and
   * its PC bit to path history, matching the TAGE branch-placeholder path.
   */
  override consumeInput(event: PredictorInputEvent): void {
    if (event.kind !== 'unconditional-branch') return;
    if (!Number.isInteger(event.sequence) || event.sequence <= this.lastTageUnconditionalSequence) {
      throw new Error('Unconditional-branch events must have strictly increasing sequence numbers.');
    }
    this.lastTageUnconditionalSequence = event.sequence;
    if (event.committedPath === false) return;
    // BranchPredictorRunner may also deliver the same event through the
    // optional observeControlFlow side channel. Use the runner's stable
    // identity here so both routes collapse to one architectural history
    // update instead of appending the same unconditional transfer twice.
    this.recordUnconditional(
      event.pc,
      `runner:unconditional:${event.sequence}:${event.pc >>> 0}`,
    );
  }

  /** Optional direct control-flow side-channel used by connected adapters. */
  observeControlFlow(event: NonConditionalControlFlowEvent): void {
    this.recordUnconditional(event.pc, event.dynamicId);
  }

  protected override resetCore(): void {
    this.core.reset();
    this.loop?.reset();
    this.lastTageUnconditionalSequence = -1;
    this.observedControlFlow.clear();
  }

  get diagnostics(): Readonly<Record<string, unknown>> {
    return {
      ...this.core.getDiagnostics(),
      ...(this.loop ? { loop: this.loop.getDiagnostics() } : {}),
    };
  }

  get referenceState(): Readonly<Record<string, unknown>> {
    return {
      globalHistory: this.globalHistory.toString(),
      historyBits: this.history.bits,
      tage: this.core.snapshotState(),
      ...(this.loop ? { loop: this.loop.snapshotState() } : {}),
    };
  }

  private recordUnconditional(pc: number, identity: string): void {
    if (this.observedControlFlow.has(identity)) return;
    this.observedControlFlow.add(identity);
    if (this.observedControlFlow.size > 4096) {
      const oldest = this.observedControlFlow.values().next().value as string | undefined;
      if (oldest !== undefined) this.observedControlFlow.delete(oldest);
    }
    const historyBefore = this.history.snapshot();
    this.history.push(true);
    this.core.advanceHistory(pc, true, historyBefore);
  }

  private confidence(state: Gem5TAGEBranchState, prediction: boolean): number {
    if (state.hitBank === 0) return prediction === state.basePrediction ? 0.55 : 0.45;
    return Math.min(0.99, 0.5 + Math.min(7, Math.abs(state.providerCounter)) / 16
      + (state.providerUseful > 0 ? 0.1 : 0));
  }
}
