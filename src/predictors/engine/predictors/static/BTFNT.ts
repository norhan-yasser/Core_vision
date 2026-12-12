/**
 * BTFNT (Backward-Taken, Forward-Not-Taken) Predictor - Static Heuristic
 *
 * Uses the direction of a direct branch target relative to the branch address
 * as a static clue about likely control flow. A backward target commonly forms
 * a loop back-edge, which is often Taken while the loop continues. A forward
 * target commonly skips over code and is predicted Not Taken by this heuristic.
 *
 * Prediction:
 * - If targetAddress is lower than the fall-through address (PC + 4), predict Taken.
 * - Otherwise, predict Not Taken.
 *
 * Update: No state is learned from execution outcomes; every prediction is
 * derived from the current branch addresses. The predictor therefore requires
 * a valid resolved target address in the supplied branch information.
 *
 * Limitation: Forward branches can also be loop-related and backward branches
 * are not guaranteed to be Taken, so this rule is only a structural heuristic.
 */

import { getMips32FallThroughAddress, type BranchInfo } from '../../core/types/BranchInfo.js';
import { StaticPredictor } from './base/StaticPredictorBase.js';
import { selectSquashed } from '../../shared/squash/selectSquashed.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for Backward Taken, Forward Not Taken.
 */
export const BTFNT_METADATA: PredictorMetadata = {
    id: "btfnt",
    displayName: "Backward Taken, Forward Not Taken",
    family: "static",
    description: "Predicts backward direct branches taken and forward direct branches not taken.",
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
    requiredInputs: ['branch-pc', 'branch-target'],
    limitations: [],
    paperReference: 'James E. Smith, A Study of Branch Prediction Strategies, ISCA 1981, Strategy 3.',
    paper: {
        title: 'A Study of Branch Prediction Strategies',
        authors: ['James E. Smith'],
        venue: 'Proceedings of the 8th Annual Symposium on Computer Architecture (ISCA)',
        year: 1981,
        url: 'https://www.engineering.iastate.edu/~zzhang/courses/cpre585-f03/reading/smith-isca81-bpred.pdf',
        artifactUrl: 'https://courses.cs.washington.edu/courses/cse548/11au/Smith-A-Study-of-Branch-Prediction-Strategies.pdf',
        version: 'Strategy 3: predict only backward branches Taken',
    }
};

export class BTFNT extends StaticPredictor {
    constructor() {
        super(BTFNT_METADATA);
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo): { taken: boolean; reason: string } {
        // A negative branch displacement is backward relative to the next sequential PC.
        // Comparing with fall-through also classifies a branch-to-self (target === PC) correctly.
        const fallThroughAddress = branch.fallThroughAddress ?? getMips32FallThroughAddress(branch.pc);
        const backward = branch.targetAddress < fallThroughAddress;
        return {
            taken: backward,
            reason: backward ? 'Target is below the fall-through address (backward edge).' : 'Target is at or above the fall-through address (forward edge).',
        };
    }

    getState(): { readonly type: 'btfnt' } {
        return { type: 'btfnt' };
    }

    squash(dynamicIds: readonly string[]): void {
        for (const context of selectSquashed(this.pendingContextsSnapshot(), dynamicIds)) {
            this.forgetPendingContext(context.branch.dynamicId);
        }
    }
}
