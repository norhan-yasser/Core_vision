/**
 * Global/Local Perceptron Predictor — Jiménez and Lin, TOCS 2002, §5.3.
 *
 * This is not a bank of independent local-only perceptrons. The published
 * Global/Local organization selects one perceptron row by branch PC and feeds
 * that single weight vector with both global-history and per-branch local-
 * history input units. The row therefore learns mixed correlations without a
 * separate chooser or a partitioned global/local predictor budget.
 *
 * Both histories are advanced speculatively at prediction time. The full local
 * history map is checkpointed with the prediction so recovery removes local
 * contributions from all squashed younger branches before appending the real
 * outcome of the mispredicted branch.
 */

import type { BranchInfo } from '../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../core/base/AbstractBranchPredictor.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import { Indexing } from '../../shared/indexing/Indexing.js';
import { LocalHistoryTable, type LocalHistorySnapshot } from '../../shared/history/LocalHistoryTable.js';
import { validateConfigNumber } from '../../utils/Validation.js';
import { GlobalHistoryPredictor, type PredictionDecision } from '../dynamic/base/GlobalHistoryPredictor.js';
import { sign } from './NeuralPredictorUtils.js';

interface GlobalLocalPerceptronState {
    readonly index: number;
    readonly features: readonly number[];
    readonly sum: number;
    readonly localCheckpoint: LocalHistorySnapshot;
}

export const LOCAL_PERCEPTRON_METADATA: PredictorMetadata = {
    id: 'local-perceptron',
    displayName: 'Global/Local Perceptron',
    family: 'neural',
    description: 'Jiménez–Lin global/local perceptron: one PC-selected perceptron vector consumes both global and per-branch local history bits.',
    implementationStatus: 'complete',
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [
        {
            sourceKind: 'published-paper',
            result: 'algorithm-level-match',
            url: 'https://www.cs.utexas.edu/~lin/papers/tocs02.pdf',
            details: 'Implements the Global/Local Perceptron in §5.3: a single PC-selected weight vector has input units driven by the global history register and by the local history register for the current branch. It does not allocate separate local perceptrons or use a tournament chooser. The chosen software profile uses equal global/local history lengths; table size and history lengths are explicit profile settings rather than a claim of matching a particular hardware budget.',
        },
    ],
    enabled: true,
    defaultConfig: {
        tableSize: 128,
        historyBits: 16,
        localHistoryBits: 16,
        maxWeight: 127,
    },
    configSchema: [
        { key: 'tableSize', label: 'Perceptron rows', description: 'Power-of-two number of PC-selected global/local perceptrons.', type: 'number', defaultValue: 128, minimum: 2, maximum: 65536, integer: true },
        { key: 'historyBits', label: 'Global history bits', description: 'Number of global conditional-branch outcome inputs.', type: 'number', defaultValue: 16, minimum: 1, maximum: 128, integer: true },
        { key: 'localHistoryBits', label: 'Local history bits', description: 'Number of per-branch outcome inputs concatenated into the selected perceptron vector.', type: 'number', defaultValue: 16, minimum: 1, maximum: 128, integer: true },
        { key: 'threshold', label: 'Training threshold', description: 'The paper reuses the global-perceptron threshold for the global/local model; default is floor(1.93 × globalHistoryBits + 14).', type: 'number', minimum: 1, maximum: 4096, integer: true },
        { key: 'maxWeight', label: 'Maximum positive weight', description: 'Signed 8-bit weight saturation bound; the paper-recommended default range is [-128, 127].', type: 'number', defaultValue: 127, minimum: 1, maximum: 127, integer: true },
    ],
    capabilities: ['direction-prediction', 'global-history', 'local-history', 'dynamic-id', 'reset', 'statistics', 'speculative-recovery'],
    requiredStaticMetadata: [],
    limitations: [
        'This implements the published Global/Local Perceptron organization, not a standalone local-only per-PC perceptron.',
        'The default equal 16+16 global/local profile and 128 rows are configurable software choices. The threshold reuses the paper\'s global-perceptron threshold for the selected global history length; no specific paper storage-budget point or author-code differential is claimed.',
        'The engine advances the local history speculatively and snapshots the local table for deterministic rollback. This is a correctness-oriented software model, not a hardware timing model.',
    ],
    paperReference: 'Daniel A. Jiménez and Calvin Lin, Neural Methods for Dynamic Branch Prediction, ACM Transactions on Computer Systems 20(4), 2002, DOI: 10.1145/571637.571639, §5.3.',
    paper: {
        title: 'Neural Methods for Dynamic Branch Prediction',
        authors: ['Daniel A. Jiménez', 'Calvin Lin'],
        venue: 'ACM Transactions on Computer Systems',
        year: 2002,
        doi: '10.1145/571637.571639',
        url: 'https://www.cs.utexas.edu/~lin/papers/tocs02.pdf',
        version: 'Global/Local Perceptron organization described in §5.3; single perceptron row with mixed global and local input units.',
    },
};

export class LocalPerceptron extends GlobalHistoryPredictor {
    private readonly localHistory: LocalHistoryTable;
    private readonly globalInputBits: number;
    private readonly localInputBits: number;
    private readonly threshold: number;
    private readonly maximumWeight: number;
    private readonly minimumWeight: number;
    private readonly weights: Int16Array[];

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(LOCAL_PERCEPTRON_METADATA, config);
        this.globalInputBits = this.history.bits;
        this.localInputBits = validateConfigNumber(config, 'localHistoryBits', 16, 1, 128);
        this.localHistory = new LocalHistoryTable(this.tableSize, this.localInputBits);
        const totalInputBits = this.globalInputBits + this.localInputBits;
        this.threshold = validateConfigNumber(config, 'threshold', Math.floor(1.93 * this.globalInputBits + 14), 1, 4096);
        this.maximumWeight = validateConfigNumber(config, 'maxWeight', 127, 1, 127);
        this.minimumWeight = -(this.maximumWeight + 1);
        this.weights = Array.from({ length: this.tableSize }, () => new Int16Array(totalInputBits + 1));
    }

    protected predictCore(branch: BranchInfo, globalBefore: bigint): PredictionDecision {
        const localBefore = this.localHistory.read(branch.pc);
        const localCheckpoint = this.localHistory.snapshot();
        const index = Indexing.pc(branch.pc, this.tableSize);
        const row = this.weights[index]!;
        const features: number[] = [];
        let sum = row[0] ?? 0;

        for (let bit = 0; bit < this.globalInputBits; bit++) {
            const feature = ((globalBefore >> BigInt(bit)) & 1n) === 1n ? 1 : -1;
            features.push(feature);
            sum += (row[bit + 1] ?? 0) * feature;
        }
        for (let bit = 0; bit < this.localInputBits; bit++) {
            const feature = ((localBefore >> BigInt(bit)) & 1n) === 1n ? 1 : -1;
            features.push(feature);
            sum += (row[this.globalInputBits + bit + 1] ?? 0) * feature;
        }

        const state: GlobalLocalPerceptronState = { index, features, sum, localCheckpoint };
        return {
            taken: sum >= 0,
            confidence: Math.min(1, Math.abs(sum) / (this.threshold * 2)),
            state,
            debugInfo: {
                algorithm: 'Jimenez-Lin-Global-Local-Perceptron',
                perceptronIndex: index,
                globalInputBits: this.globalInputBits,
                localInputBits: this.localInputBits,
                totalInputBits: features.length,
                weightedSum: sum,
                threshold: this.threshold,
                globalHistory: globalBefore.toString(2),
                localHistory: localBefore.toString(2),
                weightRange: [this.minimumWeight, this.maximumWeight],
            },
        };
    }

    override predict(branch: BranchInfo) {
        this.validatePredictionRequest(branch);
        const globalCheckpoint = this.history.snapshot();
        const decision = this.predictCore(branch, globalCheckpoint);
        this.history.push(decision.taken);
        this.localHistory.push(branch.pc, decision.taken);
        return this.issuePrediction(branch, decision.taken, {
            ...(decision.confidence === undefined ? {} : { confidence: decision.confidence }),
            ...(decision.debugInfo === undefined ? {} : { debugInfo: decision.debugInfo }),
            checkpoint: globalCheckpoint,
            state: decision.state,
        });
    }

    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const state = context.state as GlobalLocalPerceptronState;
        const actual = resolution.actualTaken;
        if (Math.abs(state.sum) <= this.threshold || (state.sum >= 0) !== actual) {
            const row = this.weights[state.index]!;
            const target = sign(actual);
            row[0] = Math.max(this.minimumWeight, Math.min(this.maximumWeight, row[0]! + target));
            for (let index = 0; index < state.features.length; index++) {
                row[index + 1] = Math.max(
                    this.minimumWeight,
                    Math.min(this.maximumWeight, row[index + 1]! + target * state.features[index]!),
                );
            }
        }
    }

    protected override recoverCore(context: PendingPredictionContext, recovery: PredictorRecovery): void {
        const state = context.state as GlobalLocalPerceptronState;
        this.localHistory.restore(state.localCheckpoint);
        this.localHistory.push(context.branch.pc, recovery.actualTaken);
    }

    protected override resetCore(): void {
        this.localHistory.reset();
        for (const row of this.weights) row.fill(0);
    }
}
