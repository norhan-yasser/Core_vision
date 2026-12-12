/**
 * Shared TAGE Variant Predictor.
 *
 * Provides the common speculative-history lifecycle and prediction pipeline
 * used by L-TAGE, TAGE-SC and TAGE-SC-L wrappers.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import { validateConfigNumber } from '../../../utils/Validation.js';
import { GlobalHistoryPredictor } from '../../dynamic/base/GlobalHistoryPredictor.js';
import { TageCore } from './TAGECore.js';
import { CBP2025TAGECore } from './CBP2025TAGECore.js';
import type { TageToken } from './TAGECore.js';
import { LoopTripPredictor } from './LoopTripPredictor.js';
import type { LoopToken } from './LoopTripPredictor.js';
import { CBP2016StatisticalCorrector8KB } from './CBP2016StatisticalCorrector8KB.js';
import type { CBP2016StatisticalToken } from './CBP2016StatisticalCorrector8KB.js';
import { CBP2025StatisticalCorrector } from './CBP2025StatisticalCorrector.js';
import type { CBP2025StatisticalToken } from './CBP2025StatisticalCorrector.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { NonConditionalControlFlowEvent } from '../../../core/types/ControlFlowEvent.js';
import { CBP2025HistoryState } from './CBP2025HistoryState.js';
import type { CBP2025HistorySnapshot } from './CBP2025HistoryState.js';
import { TAGESCLHistoryState } from './TAGESCLHistoryState.js';
import type { TAGESCLHistorySnapshot } from './TAGESCLHistoryState.js';

interface TageVariantState {
    readonly tage: TageToken;
    readonly loop?: LoopToken;
    readonly corrector?: CBP2016StatisticalToken;
    readonly cbp2025Corrector?: CBP2025StatisticalToken;
    readonly selected: 'tage' | 'loop' | 'statistical-corrector';
    readonly cbp2025HistoryCheckpoint?: CBP2025HistorySnapshot;
    readonly tageScLHistoryCheckpoint?: TAGESCLHistorySnapshot;
    readonly finalPrediction: boolean;
    readonly tageHistory: bigint;
    readonly tagePathHistory: bigint;
}

export class TAGEVariantPredictor extends GlobalHistoryPredictor {
    private readonly variant: 'l-tage' | 'tage-sc' | 'tage-sc-l';
    private readonly tage: TageCore | CBP2025TAGECore;
    private readonly loop?: LoopTripPredictor;
    private readonly corrector?: CBP2016StatisticalCorrector8KB;
    private readonly cbp2025Corrector?: CBP2025StatisticalCorrector;
    private readonly cbp2025History = new CBP2025HistoryState();
    private readonly tageScLHistory = new TAGESCLHistoryState();

    constructor(metadata: PredictorMetadata, config: Readonly<Record<string, unknown>> = {}) {
        super(metadata, config);
        this.variant = metadata.id as 'l-tage' | 'tage-sc' | 'tage-sc-l';
        // The shared history base reads metadata defaults, so pass that same
        // resolved configuration to TAGE/loop subcomponents as well.
        const effectiveConfig: Readonly<Record<string, unknown>> = { ...metadata.defaultConfig, ...config };
        this.tage = this.variant === 'tage-sc'
            ? new CBP2025TAGECore(effectiveConfig)
            : new TageCore(this.tableSize, this.history.bits, effectiveConfig);
        if (this.variant === 'l-tage' || this.variant === 'tage-sc-l') {
            this.loop = new LoopTripPredictor(
                validateConfigNumber(effectiveConfig, 'loopTableEntries', this.variant === 'tage-sc-l' ? 8 : 256, this.variant === 'tage-sc-l' ? 4 : 16, 4096),
                validateConfigNumber(effectiveConfig, 'loopConfidence', 3, 1, 15),
                {
                    associativity: validateConfigNumber(effectiveConfig, 'loopAssociativity', 4, 1, 16),
                    tagBits: validateConfigNumber(effectiveConfig, 'loopTagBits', this.variant === 'l-tage' ? 14 : 10, 4, 16),
                    iterationBits: validateConfigNumber(effectiveConfig, 'loopIterationBits', this.variant === 'l-tage' ? 14 : 10, 4, 16),
                    confidenceBits: validateConfigNumber(effectiveConfig, 'loopConfidenceBits', this.variant === 'l-tage' ? 2 : 4, 1, 8),
                    ageBits: validateConfigNumber(effectiveConfig, 'loopAgeBits', this.variant === 'l-tage' ? 8 : 4, 1, 8),
                    ...(this.variant === 'tage-sc-l' ? {
                        useDirectionBit: true,
                        restrictAllocation: true,
                        initialIterations: 0,
                        initialAge: 7,
                        optionalAgeReset: false,
                        withLoopBits: 7,
                        randomSeed: validateConfigNumber(effectiveConfig, 'loopRandomSeed', 0x9e3779b9, 0, 0xffff_ffff),
                    } : {}),
                },
            );
        }
        if (this.variant === 'tage-sc') this.cbp2025Corrector = new CBP2025StatisticalCorrector();
        if (this.variant === 'tage-sc-l') this.corrector = new CBP2016StatisticalCorrector8KB();
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo, history: bigint) {
        const usesCbP2025History = this.variant === 'tage-sc';
        const usesTageScLHistory = this.variant === 'tage-sc-l';
        const cbp2025HistoryCheckpoint = usesCbP2025History ? this.cbp2025History.snapshot() : undefined;
        const tageScLHistoryCheckpoint = usesTageScLHistory ? this.tageScLHistory.snapshot() : undefined;
        const cbp2025HistoryFeatures = usesCbP2025History ? this.cbp2025History.features(branch.pc) : undefined;
        const tageHistory = cbp2025HistoryFeatures?.tageDirectionHistory
            ?? (usesTageScLHistory ? this.tageScLHistory.direction : history);
        const tagePathHistory = cbp2025HistoryFeatures?.tagePathHistory
            ?? (usesTageScLHistory ? this.tageScLHistory.path : 0n);
        const tage = this.variant === 'tage-sc'
            ? (this.tage as CBP2025TAGECore).predict(
                branch, tageHistory, tagePathHistory, cbp2025HistoryFeatures?.tageHistoryCursor ?? 0,
                cbp2025HistoryFeatures?.tageFoldedHistory,
            )
            : (this.tage as TageCore).predict(branch, tageHistory, tagePathHistory);
        let predictedTaken = tage.prediction;
        let selected: TageVariantState['selected'] = 'tage';
        let loopToken: LoopToken | undefined;
        let correctorToken: CBP2016StatisticalToken | undefined;
        let cbp2025CorrectorToken: CBP2025StatisticalToken | undefined;

        if (this.loop) {
            loopToken = this.loop.predict(branch.pc);
            if (this.loop.shouldOverride(loopToken)) {
                predictedTaken = loopToken!.prediction;
                selected = 'loop';
            }
        }
        if (this.cbp2025Corrector && cbp2025HistoryFeatures) {
            cbp2025CorrectorToken = this.cbp2025Corrector.predict(branch.pc, cbp2025HistoryFeatures, tage);
            predictedTaken = cbp2025CorrectorToken.finalPrediction;
            if (predictedTaken !== tage.prediction) selected = 'statistical-corrector';
        } else if (this.corrector) {
            correctorToken = this.corrector.predict(branch, predictedTaken, tage);
            if (this.corrector.shouldOverride(correctorToken)) {
                predictedTaken = correctorToken.correctionPrediction;
                selected = 'statistical-corrector';
            }
        }

        const selectedConfidence = selected === 'loop' && loopToken
            ? Math.min(1, loopToken.confidence / 15)
            : selected === 'statistical-corrector' && cbp2025CorrectorToken
                ? cbp2025CorrectorToken.confidence
                : selected === 'statistical-corrector' && correctorToken
                    ? Math.min(1, Math.abs(correctorToken.score) / Math.max(1, Math.abs(correctorToken.threshold)))
                    : Math.min(1, Math.abs(tage.score) / 4);

        // The CBP2025 TAGE-SC history port consumes conditional and optional
        // non-conditional control-flow events. The side-channel is optional;
        // when absent, these histories contain only conditional branch events.
        if (usesCbP2025History) this.cbp2025History.observeConditional(branch, predictedTaken);
        if (usesTageScLHistory) {
            const insertedBits = this.tageScLHistory.observeConditional(branch, predictedTaken);
            (this.tage as TageCore).advanceTageScLHistory(
                tageHistory, insertedBits, this.tageScLHistory.direction,
            );
            if (correctorToken) {
                this.corrector!.speculativeHistoryUpdate(correctorToken, predictedTaken, this.tageScLHistory.path);
            }
        }

        const state: TageVariantState = {
            tage,
            ...(cbp2025HistoryCheckpoint ? { cbp2025HistoryCheckpoint } : {}),
            ...(tageScLHistoryCheckpoint ? { tageScLHistoryCheckpoint } : {}),
            finalPrediction: predictedTaken,
            tageHistory,
            tagePathHistory,
            ...(loopToken ? { loop: loopToken } : {}),
            ...(correctorToken ? { corrector: correctorToken } : {}),
            ...(cbp2025CorrectorToken ? { cbp2025Corrector: cbp2025CorrectorToken } : {}),
            selected,
        };
        return {
            taken: predictedTaken,
            confidence: selectedConfidence,
            state,
            debugInfo: {
                variant: this.variant,
                ...(this.variant === 'tage-sc' ? {
                    tageCoreProfile: 'CBP-NG-2025-Seznec-TAGE',
                    tageCoreGeometry: (this.tage as CBP2025TAGECore).geometry,
                    referenceTageToken: {
                        provider: tage.provider,
                        alternateProvider: tage.alternateProvider,
                        providerAssoc: tage.providerAssoc ?? 0,
                        alternateAssoc: tage.alternateAssoc ?? 0,
                        highConfidenceBank: tage.highConfidenceBank ?? -1,
                        highConfidenceAssoc: tage.highConfidenceAssoc ?? 0,
                        providerCounter: tage.providerCounter,
                        baseIndex: tage.baseIndex,
                        indices: [...tage.indices],
                        tags: [...tage.tags],
                        prediction: tage.prediction,
                        longestMatchPrediction: tage.longestMatchPrediction ?? tage.prediction,
                        highConfidencePrediction: tage.highConfidencePrediction ?? tage.prediction,
                        alternatePrediction: tage.alternate,
                        tageConfidence: tage.tageConfidence ?? 0,
                        alternateConfidence: tage.alternateConfidence ?? 0,
                        highConfidenceValue: tage.highConfidenceValue ?? 0,
                    },
                } : {}),
                ...(cbp2025HistoryFeatures ? {
                    cbp2025AuxiliaryHistory: {
                        status: 'connected-to-cbp-ng-2025-statistical-corrector',
                        globalFeatureHistory: cbp2025HistoryFeatures.globalFeatureHistory.toString(),
                        forwardPathHistory: cbp2025HistoryFeatures.forwardPathHistory.toString(),
                        backwardPathHistory: cbp2025HistoryFeatures.backwardPathHistory.toString(),
                        pathBlockHistory: cbp2025HistoryFeatures.pathBlockHistory.toString(),
                        tagePathHistory: cbp2025HistoryFeatures.tagePathHistory.toString(),
                        tageDirectionHistoryBits: cbp2025HistoryFeatures.tageDirectionHistory.toString(2).length,
                        branchImli64: cbp2025HistoryFeatures.branchImli64,
                        targetImli64: cbp2025HistoryFeatures.targetImli64,
                        branchImli4: cbp2025HistoryFeatures.branchImli4,
                        targetImli4: cbp2025HistoryFeatures.targetImli4,
                        currentBasicBlockWordAddress: cbp2025HistoryFeatures.currentBasicBlockWordAddress,
                    },
                } : {}),
                providerTable: tage.provider,
                baseIndex: tage.baseIndex,
                ...(usesTageScLHistory ? {
                    referenceTageToken: {
                        indices: [...tage.indices],
                        tags: [...tage.tags],
                        referenceIndexComponents: tage.referenceIndexComponents,
                        hitBank: tage.hitBank ?? (tage.provider + 1),
                        alternateBank: tage.alternateBank ?? (tage.alternateProvider + 1),
                        providerCounter: tage.providerCounter,
                        longestMatchPrediction: tage.longestMatchPrediction,
                        alternatePrediction: tage.alternate,
                        useAltIndex: tage.useAltIndex ?? null,
                        directionHistoryBefore: tageHistory.toString(16),
                        pathHistoryBefore: tagePathHistory.toString(16),
                    },
                } : {}),
                baseTableSize: this.tage.baseTableSize,
                taggedTableSize: this.tage.taggedTableSize,
                historyLengths: this.tage.historyLengths,
                tagePrediction: tage.prediction,
                tageScore: tage.score,
                selected,
                selectedConfidence,
                ...(loopToken ? {
                    loopPrediction: loopToken.prediction,
                    loopConfidence: loopToken.confidence,
                    loopAge: loopToken.age,
                    loopTableEntries: this.loop?.size,
                    expectedIterations: loopToken.expected,
                    ...(usesTageScLHistory ? {
                        referenceLoopToken: {
                            set: loopToken.set,
                            way: loopToken.way,
                            tag: loopToken.tag,
                            expected: loopToken.expected,
                            currentCount: loopToken.currentCount,
                            confidence: loopToken.confidence,
                            age: loopToken.age,
                            prediction: loopToken.prediction,
                            predictionValid: loopToken.predictionValid,
                        },
                    } : {}),
                } : (usesTageScLHistory ? { referenceLoopToken: null } : {})),
                ...(cbp2025CorrectorToken ? {
                    statisticalCorrectorProfile: 'CBP-NG-2025-Seznec-SC',
                    statisticalCorrectorScore: cbp2025CorrectorToken.score,
                    statisticalCorrectorThreshold: cbp2025CorrectorToken.threshold,
                    statisticalCorrectorUsed: cbp2025CorrectorToken.finalPrediction !== tage.prediction,
                    statisticalCorrectorConfidence: cbp2025CorrectorToken.confidence,
                    statisticalCorrectorSubscores: {
                        bias: cbp2025CorrectorToken.biasScore,
                        global: cbp2025CorrectorToken.globalScore,
                        local: cbp2025CorrectorToken.localScore,
                        imli: cbp2025CorrectorToken.imliScore,
                    },
                    statisticalCorrectorPartialPrediction: cbp2025CorrectorToken.partialCorrectionPrediction,
                    statisticalCorrectorHistoryLengths: {
                        global: [53, 39, 24, 11, 4], tageContext: [31, 17, 7, 2],
                        forward: [10], path: [12], backward: [11],
                        local: [25, 16, 10, 5], basicBlock: [30, 18, 9, 4],
                        localPc: [17, 8, 3], localGlobal: [45, 24, 12],
                    },
                } : {}),
                ...(correctorToken ? {
                    statisticalCorrectorHistory: this.corrector?.getDiagnostics(),
                    statisticalCorrectorScore: correctorToken.score,
                    statisticalCorrectorThreshold: correctorToken.threshold,
                    statisticalCorrectorUsed: correctorToken.usedCorrection,
                    ...(usesTageScLHistory ? {
                        referenceStatisticalCorrector: {
                            score: correctorToken.score,
                            threshold: correctorToken.threshold,
                            correctionPrediction: correctorToken.correctionPrediction,
                            usedCorrection: correctorToken.usedCorrection,
                            biasIndex: correctorToken.biasIndex,
                            biasSkIndex: correctorToken.biasSkIndex,
                            biasBankIndex: correctorToken.biasBankIndex,
                            groups: Object.fromEntries(Object.entries(correctorToken.groups).map(([name, group]) => [
                                name, { indices: [...group.indices], rawSum: group.rawSum },
                            ])),
                        },
                    } : {}),
                    statisticalCorrectorConfidence: {
                        high: correctorToken.highConfidence,
                        medium: correctorToken.mediumConfidence,
                        low: correctorToken.lowConfidence,
                    },
                    statisticalCorrectorHistoryLengths: {
                        global: [6, 3], backward: [16, 8], local: [6, 3], imli: [8],
                    },
                } : {}),

            },
        };
    }

    /**
     * Internal mutable-state snapshot for deterministic C++ differential tests.
     * This is deliberately separate from the stable application API.
     */
    getReferenceState(): Readonly<Record<string, unknown>> {
        if (this.variant === 'tage-sc') {
            return {
                profile: 'CBP-NG-2025-Seznec-TAGE-SC',
                tage: (this.tage as CBP2025TAGECore).getReferenceState(),
                corrector: this.cbp2025Corrector?.getReferenceState() ?? null,
                history: this.cbp2025History.snapshot(),
                wrapperGlobalHistory: this.globalHistory.toString(),
            };
        }
        if (this.variant !== 'tage-sc-l') {
            throw new Error('Reference state snapshots are available for TAGE-SC and TAGE-SC-L.');
        }
        return {
            tage: (this.tage as TageCore).getReferenceState(),
            loop: this.loop?.getReferenceState() ?? null,
            corrector: this.corrector?.getReferenceState() ?? null,
            history: this.tageScLHistory.snapshot(),
            wrapperGlobalHistory: this.globalHistory.toString(),
        };
    }

    /**
     * Feed an unconditional transfer into the CBP2025 TAGE-SC auxiliary histories.
     * Simulators may omit this method entirely; then the published history
     * families fall back to the conditional branches visible to this engine.
     */
    observeControlFlow(event: NonConditionalControlFlowEvent): void {
        if (this.variant === 'tage-sc') {
            this.cbp2025History.observeNonConditional(event);
            return;
        }
        if (this.variant === 'tage-sc-l') {
            const sequenceMatch = event.dynamicId.match(/(?:unconditional|control-flow):(\d+):/);
            const sequence = sequenceMatch ? Number(sequenceMatch[1]) : undefined;
            if (sequence === undefined || !Number.isSafeInteger(sequence)) {
                throw new Error('TAGE-SC-L control-flow events require a runner sequence in dynamicId.');
            }
            const historyBefore = this.tageScLHistory.direction;
            const insertedBits = this.tageScLHistory.observeUnconditional({
                kind: 'unconditional-branch', sequence, pc: event.pc, targetAddress: event.nextAddress,
                opcode: '', transferKind: event.kind === 'return' ? 'return' : event.kind === 'indirect' ? 'indirect-jump' : 'direct-jump',
                committedPath: true,
            });
            (this.tage as TageCore).advanceTageScLHistory(
                historyBefore, insertedBits, this.tageScLHistory.direction,
            );
            this.corrector?.observePathHistory(this.tageScLHistory.path);
            return;
        }
        throw new Error(`Predictor "${this.variant}" does not consume non-conditional control-flow events.`);
    }

    /** Updates the predictor state using the actual branch outcome. */
    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const actual = resolution.actualTaken;
        const state = context.state as TageVariantState;
        // The CBP reference recomputes its TAGE/SC prediction from the saved
        // prediction-time history before applying this branch's TAGE table
        // updates. Refresh the provider/bias signals first, then train SC.
        const resolvedTage = state.cbp2025Corrector
            ? (this.tage as CBP2025TAGECore).predict(
                context.branch, state.tageHistory, state.tagePathHistory,
                state.cbp2025Corrector.history.tageHistoryCursor,
                state.cbp2025Corrector.history.tageFoldedHistory,
            )
            : undefined;
        if (state.corrector) this.corrector?.update(state.corrector, actual);
        let resolvedCBP2025Corrector: CBP2025StatisticalToken | undefined;
        if (state.cbp2025Corrector && resolvedTage) {
            // Reference `update()` re-runs predict_using_given_hist() before
            // updating either SC or TAGE. Rebuild the SC token against the
            // currently-live TAGE tables, then use its partial/full decisions
            // for the source allocation and usefulness rules.
            resolvedCBP2025Corrector = this.cbp2025Corrector!.predict(
                context.branch.pc, state.cbp2025Corrector.history, resolvedTage,
            );
            this.cbp2025Corrector!.update(resolvedCBP2025Corrector, actual, resolvedTage);
        }
        // Train the loop table on every resolved branch, including warm-up
        // iterations before a tagged loop entry has been allocated.
        this.loop?.update(context.branch.pc, actual, state.loop, {
            allocate: state.finalPrediction !== actual,
            tagePrediction: state.tage.prediction,
            finalPrediction: state.finalPrediction,
        });
        if (resolvedTage && resolvedCBP2025Corrector) {
            // The author reference's update-time random mixer reads active
            // PHIST/PTGHIST after the actual history_update event. It must not
            // consume the speculative predicted outcome from the engine. The
            // lookup/token above remains based on the prediction-time history.
            const active = state.cbp2025HistoryCheckpoint
                ? this.cbp2025History.featuresAfterResolvedConditional(
                    state.cbp2025HistoryCheckpoint, context.branch, actual,
                )
                : this.cbp2025History.features(context.branch.pc);
            (this.tage as CBP2025TAGECore).update(
                resolvedTage,
                actual,
                resolvedCBP2025Corrector.partialCorrectionPrediction,
                resolvedCBP2025Corrector.correctionPrediction,
                { pathHistory: active.tagePathHistory, historyCursor: active.tageHistoryCursor },
            );
        } else {
            (this.tage as TageCore).update(state.tage, actual, state.finalPrediction);
        }
    }

    /** Restore auxiliary path/local histories to the branch checkpoint. */
    protected override recoverCore(context: PendingPredictionContext, recovery: PredictorRecovery): void {
        const state = context.state as TageVariantState;
        if (state.cbp2025HistoryCheckpoint) {
            this.cbp2025History.restore(state.cbp2025HistoryCheckpoint);
            this.cbp2025History.observeConditional(context.branch, recovery.actualTaken);
        }
        if (state.tageScLHistoryCheckpoint) {
            this.tageScLHistory.restore(state.tageScLHistoryCheckpoint);
            (this.tage as TageCore).rebuildTageScLFoldedHistory(
                state.tageScLHistoryCheckpoint.directionHistory,
            );
            const insertedBits = this.tageScLHistory.observeConditional(context.branch, recovery.actualTaken);
            (this.tage as TageCore).advanceTageScLHistory(
                state.tageScLHistoryCheckpoint.directionHistory,
                insertedBits,
                this.tageScLHistory.direction,
            );
            if (state.corrector) {
                this.corrector?.restoreHistory(state.corrector);
                this.corrector?.speculativeHistoryUpdate(
                    state.corrector, recovery.actualTaken, this.tageScLHistory.path,
                );
            }
        }
    }

    /** Restores predictor-specific tables and state to their initial values. */
    protected override resetCore(): void {
        this.tage.reset();
        this.loop?.reset();
        this.corrector?.reset();
        this.cbp2025Corrector?.reset();
        this.cbp2025History.reset();
        this.tageScLHistory.reset();
    }
}
