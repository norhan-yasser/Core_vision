/**
 * Perceptron Predictor - Neural Branch Predictor
 *
 * Models branch direction as a linear classification problem. The current
 * global-history bits are converted to signed input features, with an extra
 * bias feature, and multiplied by a PC-selected row of signed weights. The
 * weighted sum represents how strongly the observed history supports Taken
 * or Not Taken.
 *
 * Organization:
 * - Global History Register supplies the recent outcome pattern.
 * - A PC-indexed weight row stores the learned contribution of each history bit.
 * - A configurable threshold controls selective training for low-margin cases.
 *
 * Prediction: A non-negative weighted sum predicts Taken; a negative sum
 * predicts Not Taken. Update: On a wrong prediction or a score within the
 * training threshold, weights move toward the actual direction and are clipped
 * to the configured saturation limit.
 *
 * Limitation: Linear weights capture additive history correlations; they do not
 * directly model arbitrary nonlinear interactions between history bits.
 */

import type { BranchInfo } from '../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../core/base/AbstractBranchPredictor.js';
import { Indexing } from '../../shared/indexing/Indexing.js';
import { validateConfigNumber } from '../../utils/Validation.js';
import { GlobalHistoryPredictor } from '../dynamic/base/GlobalHistoryPredictor.js';
import { sign } from './NeuralPredictorUtils.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';

/**
 * Metadata and default configuration for Perceptron.
 */
export const PERCEPTRON_METADATA: PredictorMetadata = {
    id: "perceptron",
    displayName: "Perceptron",
    family: "neural",
    description: "Global-history perceptron with signed weights and threshold training.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    enabled: true,
    researchEvidence: [
        {
            sourceKind: 'published-paper',
            result: 'algorithm-level-match',
            url: 'https://www.cs.utexas.edu/~lin/papers/tocs02.pdf',
            details: 'Implements the Jiménez–Lin global perceptron equations: bipolar global-history inputs, a constant bias input, PC-selected perceptron row, nonnegative output predicts Taken, and all weights update on a miss or |y| <= floor(1.93h + 14). Weights use the paper-recommended signed 8-bit representation. The default 128 rows and 28-bit history are a configurable software profile, not a claim of matching the paper\'s 4-KB configuration.',
        },
    ],
    defaultConfig: {
        tableSize: 128,
        historyBits: 28,
    },
    configSchema: [
        {
            key: "tableSize",
            label: "Base table size",
            description: "Number of PC-indexed entries; must be a power of two.",
            type: "number",
            defaultValue: 128,
            minimum: 2,
            maximum: 65536,
            integer: true
        },
        {
            key: "historyBits",
            label: "History bits",
            description: "Number of direction-history bits. BigInt-backed histories are supported.",
            type: "number",
            defaultValue: 28,
            minimum: 1,
            maximum: 128,
            integer: true
        },
        {
            key: "perceptronCount",
            label: "Perceptron count",
            description: "Optional override for the number of indexed perceptron rows; otherwise it follows tableSize.",
            type: "number",
            minimum: 2,
            maximum: 4096,
            integer: true
        },
        {
            key: "threshold",
            label: "Training threshold",
            description: "Optional override. By default floor(1.93 × historyBits + 14) is derived from the selected global-history length.",
            type: "number",
            minimum: 1,
            maximum: 4096,
            integer: true
        },
    ],
    capabilities: [
        "direction-prediction",
        "dynamic-id",
        "reset",
        "statistics"
    ],
    requiredStaticMetadata: [],
    requiredInputs: ['branch-pc', 'branch-outcome'],
    limitations: [
        'This is the original global-history perceptron algorithm; it does not include later piecewise-linear, hashed-feature or multiperspective extensions.',
        'The default 128-row table is a project configuration. The paper-faithful training rule and history-threshold relation are implemented, but no claim is made that this table geometry reproduces a specific paper storage-budget point.',
    ],
    paperReference: "Jiménez and Lin, Dynamic Branch Prediction with Perceptrons, HPCA 2001, DOI: 10.1109/HPCA.2001.903263",
    paper: {
        title: 'Dynamic Branch Prediction with Perceptrons',
        authors: ['Daniel A. Jiménez', 'Calvin Lin'],
        venue: 'Proceedings of the Seventh International Symposium on High-Performance Computer Architecture (HPCA-7)',
        year: 2001,
        doi: '10.1109/HPCA.2001.903263',
        url: 'https://www.cs.utexas.edu/~lin/papers/hpca01.pdf',
        artifactUrl: 'https://doi.org/10.1109/HPCA.2001.903263',
        version: 'Original HPCA 2001 conference paper; expanded journal treatment: Neural Methods for Dynamic Branch Prediction, ACM TOCS 20(4), 2002, DOI 10.1145/571637.571639',
    }
};

export class Perceptron extends GlobalHistoryPredictor {
    private readonly count: number;
    private readonly threshold: number;
    private readonly weights: Int16Array[];
    private readonly minimumWeight: number;
    private readonly maximumWeight: number;
    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(PERCEPTRON_METADATA, config);
        this.count = validateConfigNumber(config, 'perceptronCount', this.tableSize, 2, 4096);
        this.threshold = validateConfigNumber(config, 'threshold', Math.floor(1.93 * Number(this.history.bits) + 14), 1, 4096);
        // Jiménez–Lin report signed 8-bit weights as their best accuracy/budget trade-off.
        this.minimumWeight = -128;
        this.maximumWeight = 127;
        this.weights = Array.from({ length: this.count }, () => new Int16Array(this.history.bits + 1));
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo, history: bigint) {
        const index = Indexing.pc(branch.pc, this.count);
        const row = this.weights[index]!;
        let sum = row[0] ?? 0;
        const features: number[] = [];
        for (let bit = 0; bit < this.history.bits; bit++) {
            const feature = ((history >> BigInt(bit)) & 1n) === 1n ? 1 : -1;
            features.push(feature);
            sum += (row[bit + 1] ?? 0) * feature;
        }
        return {
            taken: sum >= 0,
            state: {
                index,
                features,
                sum,
            },
            confidence: Math.min(1, Math.abs(sum) / (this.threshold * 2)),
            debugInfo: {
                perceptronIndex: index,
                weightedSum: sum,
                threshold: this.threshold,
                weightRange: [this.minimumWeight, this.maximumWeight],
                historyFeatures: features,
            },
        };
    }

    /** Updates the predictor state using the actual branch outcome. */
    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const actual = resolution.actualTaken;
        const state = context.state as { index: number; features: number[]; sum: number };
        if (Math.abs(state.sum) <= this.threshold || (state.sum >= 0) !== actual) {
            const row = this.weights[state.index]!;
            const target = sign(actual);
            row[0] = Math.max(this.minimumWeight, Math.min(this.maximumWeight, (row[0] ?? 0) + target));
            for (let index = 0; index < state.features.length; index++) {
                const feature = state.features[index]!;
                row[index + 1] = Math.max(
                    this.minimumWeight,
                    Math.min(this.maximumWeight, (row[index + 1] ?? 0) + target * feature),
                );
            }
        }
    }

    /** Restores predictor-specific tables and state to their initial values. */
    protected override resetCore(): void {
        for (const row of this.weights) row.fill(0);
    }
}
