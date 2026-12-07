/**
 * Compiler-Hint Predictor - Static Metadata Predictor
 *
 * Consumes the branch-direction hint supplied by an upstream compiler,
 * assembler, parser or instruction-metadata provider. The predictor does not
 * infer the hint from execution history; it trusts the metadata associated
 * with the current branch and turns that hint into a direction decision.
 *
 * Prediction:
 * - An explicit "taken" hint predicts Taken.
 * - A not-taken, absent or unsupported hint predicts Not Taken.
 *
 * Update: No adaptive state is maintained and resolved outcomes do not alter
 * later predictions. Accuracy therefore depends on the correctness and
 * availability of the supplied compiler/frontend hints.
 */

import type { BranchInfo } from '../../core/types/BranchInfo.js';
import { StaticPredictor } from './base/StaticPredictorBase.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for Compiler Hint.
 */
export const COMPILER_HINT_METADATA: PredictorMetadata = {
    id: "compiler-hint",
    displayName: "Compiler Hint",
    family: "static",
    description: "Uses a compiler/parser hint when supplied.",
    implementationStatus: "complete",
    researchFidelity: 'not-a-paper-reproduction',
    researchEvidence: [{
        sourceKind: 'project-defined', result: 'not-applicable',
        details: 'This predictor consumes an externally supplied compiler/frontend hint. It does not implement a particular compiler analysis, profile collection method or published branch prediction algorithm.'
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
    limitations: ['The quality and correctness of compiler hints are outside the predictor.', 'Missing hint uses the documented Not-Taken fallback.']
};

export class CompilerHint extends StaticPredictor {
    constructor() {
        super(COMPILER_HINT_METADATA);
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo): { taken: boolean; reason: string } {
        const hint = branch.staticMetadata?.compilerHint;
        return {
            taken: hint === 'taken',
            reason: hint ? `Compiler hint: ${hint}.` : 'Compiler hint missing; not-taken fallback.',
        };
    }
}
