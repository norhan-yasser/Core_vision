/**
 * Profile-Guided Static Predictor - Static Profile-Based Predictor
 *
 * Uses an externally collected Taken probability from a previous profiling
 * run. The upstream profiling stage attaches profileTakenProbability to the
 * branch metadata, and this predictor converts that stored frequency estimate
 * into a direction decision during the current simulation.
 *
 * Prediction: A profile probability of at least 0.5 predicts Taken; a lower
 * value predicts Not Taken. Missing profile data uses a Not-Taken fallback.
 *
 * Update: The current run does not train or revise the profile probability.
 * The same supplied profile value continues to guide later occurrences.
 *
 * Requirement: Profile data must be generated and associated with branch
 * addresses externally before this predictor can benefit from it.
 */

import type { BranchInfo } from '../../core/types/BranchInfo.js';
import { StaticPredictor } from './base/StaticPredictorBase.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for Profile-Guided Static.
 */
export const PROFILE_GUIDED_METADATA: PredictorMetadata = {
    id: "profile-guided",
    displayName: "Profile-Guided Static",
    family: "static",
    description: "Uses an externally supplied profile probability; does not learn online.",
    implementationStatus: "complete",
    researchFidelity: 'not-a-paper-reproduction',
    researchEvidence: [{
        sourceKind: 'project-defined', result: 'not-applicable',
        details: 'This predictor consumes an externally generated profile probability and thresholds it. Profile collection, path matching, context sensitivity and probability calibration are upstream responsibilities; this adapter is not a reproduction of one named profile-guided predictor.'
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
    limitations: ['Profile generation, branch identity mapping and calibration are external.', 'Missing profile data uses the documented Not-Taken fallback.']
};

export class ProfileGuided extends StaticPredictor {
    constructor() {
        super(PROFILE_GUIDED_METADATA);
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo): { taken: boolean; reason: string } {
        const probability = branch.staticMetadata?.profileTakenProbability;
        return probability === undefined
            ? { taken: false, reason: 'Profile probability missing; not-taken fallback.' }
            : {
                taken: probability >= 0.5,
                reason: `External profile taken probability ${probability.toFixed(3)}; no online learning.`,
            };
    }
}
