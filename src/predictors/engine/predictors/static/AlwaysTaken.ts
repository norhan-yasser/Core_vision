/**
 * Always-Taken Predictor - Static Baseline
 *
 * Applies a fixed policy that predicts Taken for every conditional branch.
 * The decision is independent of the branch address, opcode, target address,
 * global/local history, compiler hints and previously resolved outcomes.
 *
 * Prediction: Always return Taken.
 * Update: No learning occurs because the predictor has no counters, history
 * registers or trainable parameters. Resolution and recovery do not change its
 * future decisions.
 *
 * Purpose: Provides the opposite static baseline to Always-Not-Taken. Its
 * accuracy depends entirely on how frequently branches are Taken in the trace.
 */

import { StaticPredictor } from './base/StaticPredictorBase.js';
import { selectSquashed } from '../../shared/squash/selectSquashed.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for Always Taken.
 */
export const ALWAYS_TAKEN_METADATA: PredictorMetadata = {
    id: "always-taken",
    displayName: "Always Taken",
    family: "static",
    description: "Always predicts a conditional branch as taken.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    enabled: true,
    defaultConfig: {},
    configSchema: [],
    capabilities: [
        "direction-prediction",
        "dynamic-id",
        "reset"
    ],
    requiredStaticMetadata: [],
    requiredInputs: ['branch-outcome'],
    limitations: [],
    paperReference: 'James E. Smith, A Study of Branch Prediction Strategies, ISCA 1981, Strategy 1.',
    paper: {
        title: 'A Study of Branch Prediction Strategies',
        authors: ['James E. Smith'],
        venue: 'Proceedings of the 8th Annual Symposium on Computer Architecture (ISCA)',
        year: 1981,
        url: 'https://www.engineering.iastate.edu/~zzhang/courses/cpre585-f03/reading/smith-isca81-bpred.pdf',
        artifactUrl: 'https://courses.cs.washington.edu/courses/cse548/11au/Smith-A-Study-of-Branch-Prediction-Strategies.pdf',
        version: 'Strategy 1: always predict Taken',
    }
};

export class AlwaysTaken extends StaticPredictor {
    constructor() {
        super(ALWAYS_TAKEN_METADATA);
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(): { taken: boolean; reason: string } {
        return {
            taken: true,
            reason: 'Fixed taken policy.',
        };
    }

    getState(): { readonly type: 'alwaysTaken' } {
        return { type: 'alwaysTaken' };
    }

    squash(dynamicIds: readonly string[]): void {
        for (const context of selectSquashed(this.pendingContextsSnapshot(), dynamicIds)) {
            this.forgetPendingContext(context.branch.dynamicId);
        }
    }
}
