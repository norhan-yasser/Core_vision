/**
 * Skewed Predictor - Dynamic Specialized Predictor
 *
 * Uses the exact f0/f1/f2 index functions published for the three-bank gskewed
 * predictor by Michaud, Seznec and Uhlig (ISCA 1997). Each function maps the
 * concatenated word-address/global-history vector through the paper's H and
 * inverse-H transforms.
 *
 * Prediction: Each bank's two-bit counter votes Taken or Not Taken; the majority
 * of the three votes becomes the final prediction. Update: On a misprediction,
 * all three selected counters are trained. On a correct prediction, only banks
 * that voted correctly are trained (partial update).
 *
 * Design note: the paper's three-bank partial-update policy is implemented:
 * on a wrong final prediction all banks are trained; on a correct final
 * prediction, banks that voted incorrectly are left untouched.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { GlobalHistoryPredictor } from '../base/GlobalHistoryPredictor.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';

/**
 * Metadata and default configuration for Skewed.
 */
export const SKEWED_METADATA: PredictorMetadata = {
    id: "skewed",
    displayName: "Skewed",
    family: "dynamic",
    description: "Three-bank gskewed predictor using the published f0/f1/f2 index functions, majority voting and partial update.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [
        { sourceKind: 'published-paper', result: 'algorithm-level-match', url: 'https://ctho.org/toread/finished/p292-michaud.pdf', details: "Implements the paper's H/H-inverse transforms, f0/f1/f2 functions over the concatenated address/history vector, three-bank majority vote, 2-bit saturating counters and partial-update rule. Table and history sizes remain configurable software parameters." },
    ],
    enabled: true,
    defaultConfig: {
        tableSize: 256,
        historyBits: 8
    },
    configSchema: [
        {
            key: "tableSize",
            label: "Base table size",
            description: "Number of PC-indexed entries; must be a power of two.",
            type: "number",
            defaultValue: 256,
            minimum: 4,
            maximum: 65536,
            integer: true
        },
        {
            key: "historyBits",
            label: "History bits",
            description: "Number of direction-history bits. BigInt-backed histories are supported.",
            type: "number",
            defaultValue: 8,
            minimum: 1,
            maximum: 128,
            integer: true
        }
    ],
    capabilities: [
        "direction-prediction",
        "dynamic-id",
        "reset",
        "statistics"
    ],
    requiredStaticMetadata: [],
    paperReference: 'Pierre Michaud, André Seznec and Richard Uhlig, Trading Conflict and Capacity Aliasing in Conditional Branch Predictors, ISCA 1997, pp. 292–303, DOI: 10.1145/264107.264211.',
    paper: { title: 'Trading Conflict and Capacity Aliasing in Conditional Branch Predictors', authors: ['Pierre Michaud', 'André Seznec', 'Richard Uhlig'], venue: '24th Annual International Symposium on Computer Architecture (ISCA)', year: 1997, doi: '10.1145/264107.264211', url: 'https://ctho.org/toread/finished/p292-michaud.pdf', version: 'Three-bank gskewed predictor using f0/f1/f2 index functions and partial updates' },
    limitations: [
        'Table size and history length are configurable software parameters; a published experiment must be reproduced with the corresponding three-bank geometry and trace.',
        'The model represents direction state and index computation, not physical parallel lookup timing or circuit-level implementation.',
    ]
};

export class Skewed extends GlobalHistoryPredictor {
    private readonly banks = [new CounterTable(this.tableSize, 2, 1), new CounterTable(this.tableSize, 2, 1), new CounterTable(this.tableSize, 2, 1)];
    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(SKEWED_METADATA, { ...config, counterBits: 2 });
        if (this.tableSize < 4) throw new RangeError('Skewed tableSize must be at least 4 entries.');
    }
    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo, history: bigint) {
        const indices = ([0, 1, 2] as const).map((bank) => Indexing.skewed(branch.pc, history, this.history.bits, this.tableSize, bank));
        const values = indices.map((index, i) => this.banks[i]!.read(index));
        const votes = values.filter((value) => value >= 2).length;
        const taken = votes >= 2;
        return {
            taken,
            state: {
                indices,
                bankPredictions: values.map((value) => value >= 2),
                finalPrediction: taken,
            },
            debugInfo: {
                indices,
                indexFunction: 'Michaud-Seznec-Uhlig-f0-f1-f2',
                counters: values,
                takenVotes: votes,
                notTakenVotes: 3 - votes,
            },
        };
    }

    /** Updates the predictor state using the actual branch outcome. */
    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const actual = resolution.actualTaken;
        const state = context.state as { indices: number[]; bankPredictions: boolean[]; finalPrediction: boolean };
        const finalWasWrong = state.finalPrediction !== actual;
        state.indices.forEach((index, i) => {
            const bankWasCorrect = state.bankPredictions[i] === actual;
            if (finalWasWrong || bankWasCorrect) this.banks[i]!.update(index, actual);
        });
    }

    /** Restores predictor-specific tables and state to their initial values. */
    protected override resetCore(): void {
        this.banks.forEach((bank) => bank.reset());
    }
}
