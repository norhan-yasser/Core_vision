/**
 * Callback coordinator for Jimenez Submission 53's 64-KiB TAGE-SC-L.
 *
 * It separates speculative history update from resolution-time training and
 * preserves each branch's prediction-time history/loop checkpoints. At
 * retirement it re-evaluates TAGE/loop/SC against the saved history and the
 * then-current tables, matching the author's update-time lookup behavior.
 *
 * The FIFO multi-branch lifecycle is differentially checked through the
 * complete MPP-TAGE wrapper at several bounded pipeline depths. Arbitrary
 * out-of-order resolution and wrong-path squash/replay remain unsupported.
 */
import {
  CBP2016TAGESCL64KBHistory,
  type CBP2016TAGESCL64KBHistorySnapshot,
} from './CBP2016TAGESCL64KB.js';
import {
  CBP2016TAGESCL64KBTageLookup,
  type CBP2016TAGESCL64KBActiveRandomHistory,
  type CBP2016TAGESCL64KBTageLookupResult,
  type CBP2016TAGESCL64KBTageUpdateResult,
} from './CBP2016TAGESCL64KBTageLookup.js';
import {
  CBP2016TAGESCL64KBStatisticalCorrector,
  type CBP2016TAGESCL64KBStatisticalCorrectorToken,
  type CBP2016TAGESCL64KBStatisticalCorrectorUpdateResult,
} from './CBP2016TAGESCL64KBStatisticalCorrector.js';
import {
  CBP2016TAGESCL64KBLoopPredictor,
  type CBP2016TAGESCL64KBLoopPrediction,
  type CBP2016TAGESCL64KBLoopUpdateResult,
} from './CBP2016TAGESCL64KBLoopPredictor.js';

export interface CBP2016TAGESCL64KBPredictorPrediction {
  readonly dynamicId: string;
  readonly pc: number;
  readonly predictedTaken: boolean;
  readonly confidenceWord: number;
  readonly tagePrediction: boolean;
  readonly loopPrediction: boolean;
  readonly loopValid: boolean;
  readonly selectedByLoop: boolean;
  readonly predInter: boolean;
  readonly lsum: number;
  readonly threshold: number;
  readonly highConfidence: boolean;
  readonly mediumConfidence: boolean;
  readonly lowConfidence: boolean;
  readonly hitBank: number;
  readonly alternateBank: number;
}

export interface CBP2016TAGESCL64KBPredictorUpdateResult {
  readonly dynamicId: string;
  readonly actualTaken: boolean;
  readonly predictedTaken: boolean;
  readonly recoveredLoopState: boolean;
  readonly loop: CBP2016TAGESCL64KBLoopUpdateResult;
  readonly statisticalCorrector: CBP2016TAGESCL64KBStatisticalCorrectorUpdateResult;
  readonly tage: CBP2016TAGESCL64KBTageUpdateResult;
}

export interface CBP2016TAGESCL64KBPredictorDiagnostics {
  readonly bimodalIndex: number;
  readonly bimodalValue: number;
  readonly tagePrediction: boolean;
  readonly alternatePrediction: boolean;
  readonly longestMatchPrediction: boolean;
  readonly hitBank: number;
  readonly alternateBank: number;
  readonly alternateConfidence: boolean;
  readonly highConfidence: boolean;
  readonly mediumConfidence: boolean;
  readonly lowConfidence: boolean;
  readonly taggedIndexes: readonly number[];
  readonly tags: readonly number[];
  readonly loopPrediction: boolean;
  readonly loopValid: boolean;
  readonly loopHitWay: number;
  readonly loopLookupBase: number;
  readonly loopBankIndex: number;
  readonly loopTag: number;
  readonly predInter: boolean;
  readonly score: number;
  readonly threshold: number;
  readonly confidenceWord: number;
}

export interface CBP2016TAGESCL64KBPredictorSnapshot {
  readonly history: ReturnType<CBP2016TAGESCL64KBHistory['snapshot']>;
  readonly tage: ReturnType<CBP2016TAGESCL64KBTageLookup['snapshot']>;
  readonly statisticalCorrector: ReturnType<CBP2016TAGESCL64KBStatisticalCorrector['snapshot']>;
  readonly loop: ReturnType<CBP2016TAGESCL64KBLoopPredictor['snapshot']>;
  readonly pendingPredictions: number;
}

interface PendingPrediction {
  readonly prediction: CBP2016TAGESCL64KBPredictorPrediction;
  readonly historyAtPrediction: CBP2016TAGESCL64KBHistorySnapshot;
  readonly tage: CBP2016TAGESCL64KBTageLookupResult;
  readonly corrector: CBP2016TAGESCL64KBStatisticalCorrectorToken;
  readonly loop: CBP2016TAGESCL64KBLoopPrediction;
  historyUpdated: boolean;
}


/** Complete mutable checkpoint used only by the enclosing MPP-TAGE recovery coordinator. */
export interface CBP2016TAGESCL64KBPredictorRecoveryCheckpoint {
  readonly state: CBP2016TAGESCL64KBPredictorSnapshot;
  readonly pending: readonly (readonly [string, PendingPrediction])[];
  readonly lastDiagnostics?: CBP2016TAGESCL64KBPredictorDiagnostics;
}

function packConfidenceWord(
  lsum: number,
  highConfidence: boolean,
  mediumConfidence: boolean,
  lowConfidence: boolean,
  predInter: boolean,
  predTaken: boolean,
): number {
  const signedScore = BigInt.asIntN(32, BigInt(Math.trunc(lsum)));
  let packed = BigInt.asUintN(32, signedScore << 5n);
  packed |= BigInt(Number(highConfidence)) << 4n;
  packed |= BigInt(Number(mediumConfidence)) << 3n;
  packed |= BigInt(Number(lowConfidence)) << 2n;
  packed |= BigInt(Number(predInter)) << 1n;
  packed |= BigInt(Number(predTaken));
  return Number(BigInt.asUintN(32, packed));
}

function validateDynamicId(dynamicId: string): void {
  if (typeof dynamicId !== 'string' || dynamicId.length === 0) {
    throw new TypeError('dynamicId must be a non-empty string.');
  }
}

function validateDirection(value: boolean, name: string): void {
  if (typeof value !== 'boolean') throw new TypeError(`${name} must be a boolean.`);
}

function validateAddress(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
    throw new RangeError(`${name} must be an unsigned 32-bit address.`);
  }
}

/**
 * Submission 53's 64-KiB TAGE-SC-L callback composition for serial traces.
 *
 * `historyUpdate()` accepts both directions explicitly:
 * - `historyUpdatePrediction`: the direction supplied by the simulator to
 *   spec_update (which can be an outer MPP-combined direction).
 * - `actualTaken`: the outcome used by the author's conditional history.
 *
 * `update()` trains TAGE/SC using the TAGE-SC-L prediction captured at fetch,
 * matching the serial author callback flow where no other resolution can
 * train these tables between predict and update.
 */
export class CBP2016TAGESCL64KBPredictor {
  private historyState = new CBP2016TAGESCL64KBHistory();
  private tageState = new CBP2016TAGESCL64KBTageLookup(this.historyState);
  private correctorState = new CBP2016TAGESCL64KBStatisticalCorrector();
  private loopState = new CBP2016TAGESCL64KBLoopPredictor();
  private readonly pending = new Map<string, PendingPrediction>();
  private _lastDiagnostics: CBP2016TAGESCL64KBPredictorDiagnostics | undefined;

  get history(): CBP2016TAGESCL64KBHistory { return this.historyState; }
  get tage(): CBP2016TAGESCL64KBTageLookup { return this.tageState; }
  get statisticalCorrector(): CBP2016TAGESCL64KBStatisticalCorrector { return this.correctorState; }
  get loop(): CBP2016TAGESCL64KBLoopPredictor { return this.loopState; }
  get lastDiagnostics(): CBP2016TAGESCL64KBPredictorDiagnostics | undefined { return this._lastDiagnostics; }

  /** Run the author's TAGE -> loop override -> SC prediction sequence. */
  predict(dynamicId: string, pc: number): CBP2016TAGESCL64KBPredictorPrediction {
    validateDynamicId(dynamicId);
    validateAddress(pc, 'pc');
    if (this.pending.has(dynamicId)) throw new Error(`Prediction ${dynamicId} is already pending.`);

    const historyAtPrediction = this.historyState.snapshot();
    const tage = this.tageState.predict(pc);
    const loop = this.loopState.predict(pc, tage.tagePrediction);
    const predInter = loop.prediction;
    const corrector = this.correctorState.predict({
      pc,
      predInter,
      highConfidence: tage.highConfidence,
      mediumConfidence: tage.mediumConfidence,
      lowConfidence: tage.lowConfidence,
      longestMatchPrediction: tage.longestMatchPrediction,
      alternatePrediction: tage.alternatePrediction,
      hitBank: tage.hitBank,
      alternateBank: tage.alternateBank,
      history: historyAtPrediction,
    });
    const confidenceWord = packConfidenceWord(
      corrector.score,
      tage.highConfidence,
      tage.mediumConfidence,
      tage.lowConfidence,
      predInter,
      corrector.finalPrediction,
    );

    const prediction = Object.freeze({
      dynamicId,
      pc: pc >>> 0,
      predictedTaken: corrector.finalPrediction,
      confidenceWord,
      tagePrediction: tage.tagePrediction,
      loopPrediction: loop.loopPrediction,
      loopValid: loop.loopValid,
      selectedByLoop: loop.selectedByLoop,
      predInter,
      lsum: corrector.score,
      threshold: corrector.threshold,
      highConfidence: tage.highConfidence,
      mediumConfidence: tage.mediumConfidence,
      lowConfidence: tage.lowConfidence,
      hitBank: tage.hitBank,
      alternateBank: tage.alternateBank,
    });
    const diagnostics = Object.freeze({
      bimodalIndex: tage.bimodalIndex,
      bimodalValue: tage.bimodalValue,
      tagePrediction: tage.tagePrediction,
      alternatePrediction: tage.alternatePrediction,
      longestMatchPrediction: tage.longestMatchPrediction,
      hitBank: tage.hitBank,
      alternateBank: tage.alternateBank,
      alternateConfidence: tage.alternateConfidence,
      highConfidence: tage.highConfidence,
      mediumConfidence: tage.mediumConfidence,
      lowConfidence: tage.lowConfidence,
      taggedIndexes: tage.taggedIndexes,
      tags: tage.tags,
      loopPrediction: loop.loopPrediction,
      loopValid: loop.loopValid,
      loopHitWay: loop.hitWay,
      loopLookupBase: loop.lookupBase,
      loopBankIndex: loop.bankIndex,
      loopTag: loop.tag,
      predInter,
      score: corrector.score,
      threshold: corrector.threshold,
      confidenceWord,
    });
    this.pending.set(dynamicId, {
      prediction,
      historyAtPrediction,
      tage,
      corrector,
      loop,
      historyUpdated: false,
    });
    this._lastDiagnostics = diagnostics;
    return prediction;
  }

  /**
   * Apply the source `history_update` callback. Loop state consumes the active
   * pre-history-update path/cursor and shared RNG before conditional history
   * advances, matching the order in CBP2016_TAGE_SC_L::HistoryUpdate().
   */
  historyUpdate(
    dynamicId: string,
    historyUpdatePrediction: boolean,
    actualTaken: boolean,
    nextPc: number,
  ): CBP2016TAGESCL64KBLoopUpdateResult {
    validateDynamicId(dynamicId);
    validateDirection(historyUpdatePrediction, 'historyUpdatePrediction');
    validateDirection(actualTaken, 'actualTaken');
    validateAddress(nextPc, 'nextPc');
    const context = this.pending.get(dynamicId);
    if (!context) throw new Error(`No pending prediction exists for ${dynamicId}.`);
    if (context.historyUpdated) throw new Error(`History update for ${dynamicId} was already applied.`);

    const activeRandomHistory: CBP2016TAGESCL64KBActiveRandomHistory = Object.freeze({
      pathHistory: this.historyState.pathHistory,
      historyCursor: this.historyState.historyPointer,
    });
    const randomSource = Object.freeze({
      next: (history: CBP2016TAGESCL64KBActiveRandomHistory) => this.tageState.nextRandom(history),
    });
    const loopResult = this.loopState.speculativeHistoryUpdate(
      context.loop,
      historyUpdatePrediction,
      activeRandomHistory,
      randomSource,
    );
    this.historyState.updateConditional(context.prediction.pc, actualTaken, nextPc);
    context.historyUpdated = true;
    return loopResult;
  }

  /** Apply Submission 53 TrackOtherInst to the active path history. */
  trackOtherInst(pc: number, nextPc: number, indirect: boolean): void {
    validateAddress(pc, 'pc');
    validateAddress(nextPc, 'nextPc');
    if (typeof indirect !== 'boolean') throw new TypeError('indirect must be a boolean.');
    this.historyState.updateUnconditional(pc, true, nextPc, indirect);
  }

  /** Apply loop recovery, SC training, then TAGE training in author order. */
  update(
    dynamicId: string,
    actualTaken: boolean,
    _nextPc: number,
  ): CBP2016TAGESCL64KBPredictorUpdateResult {
    validateDynamicId(dynamicId);
    validateDirection(actualTaken, 'actualTaken');
    const context = this.pending.get(dynamicId);
    if (!context) throw new Error(`No pending prediction exists for ${dynamicId}.`);
    if (!context.historyUpdated) throw new Error(`History update for ${dynamicId} must precede resolution.`);

    // Submission 53 re-runs predict_using_given_hist() at update time. This
    // intentionally re-evaluates the saved prediction-time history against the
    // current TAGE/SC tables after older branches may already have trained.
    const resolutionTage = this.tageState.predict(context.prediction.pc, context.historyAtPrediction);
    const resolutionLoop = this.loopState.predictFromCheckpoint(
      context.prediction.pc,
      resolutionTage.tagePrediction,
      context.loop.checkpoint,
    );
    const resolutionCorrector = this.correctorState.predict({
      pc: context.prediction.pc,
      predInter: resolutionLoop.prediction,
      highConfidence: resolutionTage.highConfidence,
      mediumConfidence: resolutionTage.mediumConfidence,
      lowConfidence: resolutionTage.lowConfidence,
      longestMatchPrediction: resolutionTage.longestMatchPrediction,
      alternatePrediction: resolutionTage.alternatePrediction,
      hitBank: resolutionTage.hitBank,
      alternateBank: resolutionTage.alternateBank,
      history: context.historyAtPrediction,
    });
    const resolutionConfidenceWord = packConfidenceWord(
      resolutionCorrector.score,
      resolutionTage.highConfidence,
      resolutionTage.mediumConfidence,
      resolutionTage.lowConfidence,
      resolutionLoop.prediction,
      resolutionCorrector.finalPrediction,
    );
    this._lastDiagnostics = Object.freeze({
      bimodalIndex: resolutionTage.bimodalIndex,
      bimodalValue: resolutionTage.bimodalValue,
      tagePrediction: resolutionTage.tagePrediction,
      alternatePrediction: resolutionTage.alternatePrediction,
      longestMatchPrediction: resolutionTage.longestMatchPrediction,
      hitBank: resolutionTage.hitBank,
      alternateBank: resolutionTage.alternateBank,
      alternateConfidence: resolutionTage.alternateConfidence,
      highConfidence: resolutionTage.highConfidence,
      mediumConfidence: resolutionTage.mediumConfidence,
      lowConfidence: resolutionTage.lowConfidence,
      taggedIndexes: resolutionTage.taggedIndexes,
      tags: resolutionTage.tags,
      loopPrediction: resolutionLoop.loopPrediction,
      loopValid: resolutionLoop.loopValid,
      loopHitWay: resolutionLoop.hitWay,
      loopLookupBase: resolutionLoop.lookupBase,
      loopBankIndex: resolutionLoop.bankIndex,
      loopTag: resolutionLoop.tag,
      predInter: resolutionLoop.prediction,
      score: resolutionCorrector.score,
      threshold: resolutionCorrector.threshold,
      confidenceWord: resolutionConfidenceWord,
    });

    const activeRandomHistory: CBP2016TAGESCL64KBActiveRandomHistory = Object.freeze({
      pathHistory: this.historyState.pathHistory,
      historyCursor: this.historyState.historyPointer,
    });
    const randomSource = Object.freeze({
      next: (history: CBP2016TAGESCL64KBActiveRandomHistory) => this.tageState.nextRandom(history),
    });

    // The author first repairs speculative loop history from its original
    // checkpoint, using the re-evaluated loop/TAGE/SC decision.
    const loopResult = this.loopState.resolve(
      context.loop,
      actualTaken,
      resolutionCorrector.finalPrediction,
      activeRandomHistory,
      randomSource,
      resolutionLoop,
    );
    // The author SC update precedes TAGE table/allocation training.
    this.correctorState.discard(context.corrector);
    this.tageState.discard(context.tage);
    const correctorResult = this.correctorState.train(resolutionCorrector, actualTaken);
    const tageResult = this.tageState.train(
      resolutionTage,
      actualTaken,
      resolutionCorrector.finalPrediction,
      activeRandomHistory,
    );
    this.pending.delete(dynamicId);

    return Object.freeze({
      dynamicId,
      actualTaken,
      predictedTaken: context.prediction.predictedTaken,
      recoveredLoopState: loopResult.recoveredAfterMisprediction,
      loop: loopResult,
      statisticalCorrector: correctorResult,
      tage: tageResult,
    });
  }

  /** Discard a younger prediction that was squashed before history/update callbacks. */
  discardPending(dynamicId: string): boolean {
    validateDynamicId(dynamicId);
    return this.pending.delete(dynamicId);
  }

  snapshot(): CBP2016TAGESCL64KBPredictorSnapshot {
    return Object.freeze({
      history: this.historyState.snapshot(),
      tage: this.tageState.snapshot(),
      statisticalCorrector: this.correctorState.snapshot(),
      loop: this.loopState.snapshot(),
      pendingPredictions: this.pending.size,
    });
  }

  /** Capture predictor tables, speculative history, RNG, and live callback tokens. */
  captureRecoveryCheckpoint(): CBP2016TAGESCL64KBPredictorRecoveryCheckpoint {
    const pending = Array.from(this.pending.entries(), ([dynamicId, context]) => [
      dynamicId,
      { ...context },
    ] as const);
    return Object.freeze({
      state: this.snapshot(),
      pending: Object.freeze(pending),
      ...(this._lastDiagnostics === undefined ? {} : { lastDiagnostics: this._lastDiagnostics }),
    });
  }

  /** Restore a callback checkpoint, including opaque author tokens consumed by a later resolve callback. */
  restoreRecoveryCheckpoint(checkpoint: CBP2016TAGESCL64KBPredictorRecoveryCheckpoint): void {
    if (!checkpoint || !checkpoint.state || !Array.isArray(checkpoint.pending)) {
      throw new TypeError('TAGE-SC-L recovery checkpoint is invalid.');
    }
    this.historyState.restore(checkpoint.state.history);
    this.tageState.restore(checkpoint.state.tage);
    this.correctorState.restore(checkpoint.state.statisticalCorrector);
    this.loopState.restore(checkpoint.state.loop);
    this.pending.clear();
    for (const [dynamicId, context] of checkpoint.pending) {
      if (typeof dynamicId !== 'string' || dynamicId.length === 0 || !context || context.prediction.dynamicId !== dynamicId) {
        throw new TypeError('TAGE-SC-L recovery checkpoint contains an invalid pending entry.');
      }
      this.pending.set(dynamicId, { ...context });
    }
    const contexts = Array.from(this.pending.values());
    this.tageState.restorePendingTokens(contexts.map((context) => context.tage));
    this.correctorState.restorePendingTokens(contexts.map((context) => context.corrector));
    this.loopState.restorePendingTokens(
      contexts.map((context) => context.loop),
      contexts.filter((context) => context.historyUpdated).map((context) => context.loop),
    );
    this._lastDiagnostics = checkpoint.lastDiagnostics;
  }

  /** Reset all 64-KiB TAGE-SC-L mutable state and outstanding callbacks. */
  reset(): void {
    this.historyState = new CBP2016TAGESCL64KBHistory();
    this.tageState = new CBP2016TAGESCL64KBTageLookup(this.historyState);
    this.correctorState = new CBP2016TAGESCL64KBStatisticalCorrector();
    this.loopState = new CBP2016TAGESCL64KBLoopPredictor();
    this.pending.clear();
    this._lastDiagnostics = undefined;
  }
}
