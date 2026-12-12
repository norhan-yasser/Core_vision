/**
 * Control-Flow-Graph Probability Predictor - Static Analysis Heuristic
 *
 * Uses a Taken probability computed by an upstream control-flow-graph analysis.
 * The probability is supplied with the branch's static metadata, so this
 * predictor does not estimate probabilities from the current execution trace.
 * It simply converts the external probability into a direction decision.
 *
 * Prediction: Predict Taken when cfgTakenProbability is at least 0.5; otherwise
 * predict Not Taken. If the probability is missing, use the deterministic
 * Not-Taken fallback.
 *
 * Update: No online training is performed. Any improvement must come from the
 * quality of the CFG analysis that generated the metadata before simulation.
 *
 * Requirement: The upstream frontend/analyzer must attach a meaningful CFG
 * taken probability to each branch for this heuristic to provide value.
 */

import type { BranchInfo } from '../../core/types/BranchInfo.js';
import { StaticPredictor } from './base/StaticPredictorBase.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for CFG Probability.
 */
export const CFG_PROBABILITY_METADATA: PredictorMetadata = {
    id: "cfg-probability",
    displayName: "CFG Probability",
    family: "static",
    description: "Uses an externally computed CFG taken probability.",
    implementationStatus: "complete",
    researchFidelity: 'not-a-paper-reproduction',
    researchEvidence: [{
        sourceKind: 'project-defined', result: 'not-applicable',
        details: 'This is a thin adapter that thresholds a probability supplied by an external CFG analyzer. The CFG probability estimator and its training/calibration procedure are outside this predictor, so no particular published CFG predictor is reproduced.'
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
    limitations: ['The probability estimator and calibration are external to this predictor.', 'Missing probability uses the documented Not-Taken fallback.']
};

export class CFGProbability extends StaticPredictor {
    constructor() {
        super(CFG_PROBABILITY_METADATA);
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo): { taken: boolean; reason: string } {
        const probability = branch.staticMetadata?.cfgTakenProbability;
        return probability === undefined
            ? { taken: false, reason: 'CFG probability missing; not-taken fallback.' }
            : {
                taken: probability >= 0.5,
                reason: `CFG taken probability ${probability.toFixed(3)}; threshold 0.5.`,
            };
    }
}
