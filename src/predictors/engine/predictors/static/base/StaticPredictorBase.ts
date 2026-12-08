/**
 * Static Predictor Base.
 *
 * Implements the common lifecycle for stateless direction rules. Each
 * concrete predictor owns its metadata and supplies a small predictCore()
 * implementation;
 the default training and recovery hooks are intentionally
 * empty because static rules do not maintain learned state.
 */
import { AbstractBranchPredictor, type PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';

/** Direction decision produced by a static predictor. */
export interface StaticPredictionDecision {
    readonly taken: boolean;
    readonly reason: string;
    readonly confidence?: number;
}

/** Shared lifecycle for stateless prediction rules. */
export abstract class StaticPredictor extends AbstractBranchPredictor {
    protected constructor(metadata: PredictorMetadata) {
        super(metadata);
    }

    /** Calculates the branch direction using static information only. */
    protected abstract predictCore(branch: BranchInfo): StaticPredictionDecision;

    /** Static predictors do not update learned tables. */
    protected updateCore(_context: PendingPredictionContext, _resolution: BranchResolution): void {}

    /** Static predictors own no speculative state to restore. */
    protected recoverCore(_context: PendingPredictionContext, _recovery: PredictorRecovery): void {}

    /** Static predictors own no learned tables to reset. */
    protected resetCore(): void {}

    /** Issues a prediction and records its pending dynamic ID. */
    predict(branch: BranchInfo) {
        this.validatePredictionRequest(branch);
        const decision = this.predictCore(branch);

        return this.issuePrediction(branch, decision.taken, {
            confidence: decision.confidence ?? 1,
            debugInfo: {
                strategy: this.metadata.id,
                reason: decision.reason,
            },
        });
    }

    /** Validates and retires a resolved static prediction. */
    update(resolution: BranchResolution): void {
        const context = this.validateResolution(resolution);
        this.updateCore(context, resolution);
        this.resolvePending(resolution);
    }

    /** Retires the mispredicted and squashed static prediction contexts. */
    recover(recovery: PredictorRecovery): void {
        const context = this.validateRecovery(recovery);
        this.recoverCore(context, recovery);
        this.finishRecovery(recovery);
    }

    /** Clears pending contexts;
    there are no learned tables to reset. */
    reset(): void {
        this.resetCore();
        this.clearPending();
    }
}
