/**
 * Always-Not-Taken Predictor - Static Baseline
 *
 * Applies a fixed policy that predicts Not Taken for every conditional branch.
 * The decision is independent of the branch address, opcode, target address,
 * global/local history, compiler hints and previously resolved outcomes.
 *
 * Prediction: Always return Not Taken.
 * Update: No learning occurs because the predictor has no counters, history
 * registers or trainable parameters. Resolution and recovery do not change its
 * future decisions.
 *
 * Purpose: Provides a minimal static baseline for comparing more sophisticated
 * predictors. Its accuracy depends entirely on the workload's overall branch
 * direction distribution.
 */

import { StaticPredictor } from './base/StaticPredictorBase.js';
import { selectSquashed } from '../../shared/squash/selectSquashed.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for Always Not Taken.
 */
export const ALWAYS_NOT_TAKEN_METADATA: PredictorMetadata = {
    id: "always-not-taken",
    displayName: "Always Not Taken",
    family: "static",
    description: "Always predicts a conditional branch as not taken.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [{
        sourceKind: 'published-paper', result: 'algorithm-level-match',
        url: 'https://ctho.org/toread/finished/smith2.pdf',
        details: 'Smith explicitly identifies Always-Not-Taken as the converse of Strategy 1 in the discussion of static prediction strategies. This implementation reproduces that fixed direction policy; it does not claim a separate numbered strategy or a hardware-specific configuration.'
    }],
    enabled: true,
    defaultConfig: {},
    configSchema: [],
    capabilities: [
        "direction-prediction",
        "dynamic-id",
        "reset"
    ],
    requiredStaticMetadata: [],
    paperReference: 'James E. Smith, A Study of Branch Prediction Strategies, originally published in Proceedings of the 8th Annual Symposium on Computer Architecture, 1981, pp. 135–148; Always-Not-Taken is described as the converse of Strategy 1.',
    limitations: ['Fixed static baseline; no learning or branch-specific input is used.', 'The paper discusses this policy as the converse of Strategy 1 rather than assigning it a separate strategy number.']
};

export class AlwaysNotTaken extends StaticPredictor {
    constructor() {
        super(ALWAYS_NOT_TAKEN_METADATA);
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(): { taken: boolean; reason: string } {
        return {
            taken: false,
            reason: 'Fixed not-taken policy.',
        };
    }

    getState(): { readonly type: 'alwaysNotTaken' } {
        return { type: 'alwaysNotTaken' };
    }

    squash(dynamicIds: readonly string[]): void {
        for (const context of selectSquashed(this.pendingContextsSnapshot(), dynamicIds)) {
            this.forgetPendingContext(context.branch.dynamicId);
        }
    }
}
