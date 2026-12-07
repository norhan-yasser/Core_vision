/**
 * Static Loop Predictor - Static Metadata Heuristic
 *
 * Relies on loop information produced by an upstream compiler, parser or
 * control-flow analysis. Rather than learning iteration counts from runtime
 * behavior, it inspects explicit metadata describing whether a branch is a
 * loop back-edge, whether it is likely Taken, or how many iterations are
 * expected.
 *
 * Prediction priority:
 * - Use loop.likelyTaken when that field is provided.
 * - Otherwise use loop.isLoopBackEdge when it is provided.
 * - Otherwise predict Taken when expectedIterations is greater than one.
 * - If no usable loop metadata exists, predict Not Taken.
 *
 * Update: No dynamic loop model is trained. Prediction quality depends on the
 * completeness and accuracy of the static loop metadata supplied upstream.
 */

import type { BranchInfo } from '../../core/types/BranchInfo.js';
import { StaticPredictor } from './base/StaticPredictorBase.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for Static Loop Heuristic.
 */
export const STATIC_LOOP_METADATA: PredictorMetadata = {
    id: "static-loop",
    displayName: "Static Loop Heuristic",
    family: "static",
    description: "Uses explicit loop metadata supplied by the upstream frontend.",
    implementationStatus: "complete",
    researchFidelity: 'not-a-paper-reproduction',
    researchEvidence: [{
        sourceKind: 'project-defined', result: 'not-applicable',
        details: 'This predictor is a metadata adapter for upstream loop analysis. It consumes likelyTaken, isLoopBackEdge or expectedIterations, but does not implement a named published static loop-prediction algorithm or a compiler loop-analysis pass.'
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
    limitations: ['Prediction depends entirely on optional upstream loop metadata; this predictor does not discover loops.', 'It is a project-defined metadata adapter, not a reproduction of the L-TAGE loop table.']
};

export class StaticLoop extends StaticPredictor {
    constructor() {
        super(STATIC_LOOP_METADATA);
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo): { taken: boolean; reason: string } {
        const hint = branch.staticMetadata?.loop;
        if (hint?.likelyTaken !== undefined) {
            return {
                taken: hint.likelyTaken,
                reason: 'Used explicit loop.likelyTaken metadata.',
            };
        }
        if (hint?.isLoopBackEdge !== undefined) return {
            taken: hint.isLoopBackEdge,
            reason: 'Used explicit loop.isLoopBackEdge metadata.',
        };
        if (hint?.expectedIterations !== undefined) {
            return {
                taken: hint.expectedIterations > 1,
                reason: `Used expected loop iteration count ${hint.expectedIterations}.`,
            };
        }
        return {
            taken: false,
            reason: 'Loop metadata unavailable; deterministic not-taken fallback.',
        };
    }
}
