/**
 * Global-History Predictor Base.
 *
 * Owns the speculative global-history lifecycle shared by global-history
 * predictors. Concrete algorithms implement the four core hooks while this
 * class handles prediction checkpoints, resolution and recovery.
 */
import { AbstractBranchPredictor, type PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { PredictorInputEvent } from '../../../core/types/PredictorInput.js';
import type { IResearchInputPredictor } from '../../../core/interfaces/IResearchInputPredictor.js';
import { GlobalHistoryRegister } from '../../../shared/history/GlobalHistoryRegister.js';
import { validateConfigNumber } from '../../../utils/Validation.js';

/** Result produced by an algorithm using a pre-prediction history snapshot. */
export type PredictionDecision = {
    readonly taken: boolean;
    readonly confidence?: number;
    readonly state?: unknown;
    readonly debugInfo?: Readonly<Record<string, unknown>>;
};

/**
 * Template base for predictors indexed by global branch history.
 *
 * The history is updated speculatively at prediction time. A misprediction
 * restores the checkpoint saved for that branch before appending its real
 * outcome, so younger wrong-path predictions do not remain in the register.
 */
export abstract class GlobalHistoryPredictor extends AbstractBranchPredictor implements IResearchInputPredictor {
    protected readonly history: GlobalHistoryRegister;
    protected readonly tableSize: number;
    protected readonly counterBits: number;
    private lastUnconditionalSequence = -1;

    protected constructor(metadata: PredictorMetadata, config: Readonly<Record<string, unknown>> = {}) {
        super(metadata);

        this.tableSize = validateConfigNumber(
            config,
            'tableSize',
            Number(metadata.defaultConfig.tableSize ?? 256),
            2,
            65536,
        );
        if ((this.tableSize & (this.tableSize - 1)) !== 0) {
            throw new RangeError('tableSize must be a power of two.');
        }

        const historyBits = validateConfigNumber(
            config,
            'historyBits',
            Number(metadata.defaultConfig.historyBits ?? 8),
            1,
            8192,
        );
        this.counterBits = validateConfigNumber(
            config,
            'counterBits',
            Number(metadata.defaultConfig.counterBits ?? 2),
            1,
            8,
        );
        this.history = new GlobalHistoryRegister(historyBits);
    }

    /**
     * Adds an unconditional control transfer to the same global branch stream.
     * MIPS jumps/calls are always Taken for direction history; callers must
     * deliver them in program order at fetch, marking wrong-path events false.
     */
    consumeInput(event: PredictorInputEvent): void {
        // The runner broadcasts typed events to every input-capable predictor.
        // A predictor whose published model excludes this event must ignore it,
        // not fail the entire multi-predictor evaluation.
        if (event.kind !== 'unconditional-branch' || !this.metadata.requiredInputs?.includes('unconditional-branch-outcome')) {
            return;
        }
        if (event.sequence <= this.lastUnconditionalSequence) {
            throw new Error('Unconditional-branch events must have strictly increasing sequence numbers.');
        }
        this.lastUnconditionalSequence = event.sequence;
        if (event.committedPath !== false) this.history.push(true);
    }

    /** Computes one direction using the supplied pre-branch history snapshot. */
    protected abstract predictCore(branch: BranchInfo, history: bigint): PredictionDecision;

    /** Updates algorithm-specific tables using the resolved branch outcome. */
    protected abstract updateCore(context: PendingPredictionContext, resolution: BranchResolution): void;

    /**
     * Performs algorithm-specific recovery work.
     *
     * Most predictors train tables only when a branch resolves, so restoring
     * global history is sufficient and this hook intentionally defaults to a
     * no-op. Predictors with speculative auxiliary state may override it.
     */
    protected recoverCore(_context: PendingPredictionContext, _recovery: PredictorRecovery): void {}

    /** Clears algorithm-specific tables when the predictor is reset. */
    protected resetCore(): void {}

    /** Predicts from a checkpoint and appends the predicted direction speculatively. */
    predict(branch: BranchInfo) {
        this.validatePredictionRequest(branch);

        const checkpoint = this.history.snapshot();
        const decision = this.predictCore(branch, checkpoint);
        this.history.push(decision.taken);

        return this.issuePrediction(branch, decision.taken, {
            ...(decision.confidence === undefined ? {} : { confidence: decision.confidence }),
            ...(decision.debugInfo === undefined ? {} : { debugInfo: decision.debugInfo }),
            checkpoint,
            ...(decision.state === undefined ? {} : { state: decision.state }),
        });
    }

    /** Trains the predictor and marks the matching dynamic branch as resolved. */
    update(resolution: BranchResolution): void {
        const context = this.validateResolution(resolution);
        this.updateCore(context, resolution);
        this.resolvePending(resolution);
    }

    /** Restores pre-branch history and applies the actual direction after a misprediction. */
    recover(recovery: PredictorRecovery): void {
        const context = this.validateRecovery(recovery);
        if (typeof context.checkpoint !== 'bigint') {
            throw new Error('Missing global-history checkpoint for recovery.');
        }

        this.history.restore(context.checkpoint);
        this.history.push(recovery.actualTaken);
        this.recoverCore(context, recovery);
        this.finishRecovery(recovery);
    }

    /** Resets global history, algorithm tables and pending branch contexts. */
    reset(): void {
        this.history.reset();
        this.lastUnconditionalSequence = -1;
        this.resetCore();
        this.clearPending();
    }

    /** Current speculative global-history register value. */
    get globalHistory(): bigint {
        return this.history.value;
    }
}
