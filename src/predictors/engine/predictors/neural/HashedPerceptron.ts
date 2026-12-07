/**
 * Hashed Perceptron — Tarjan and Skadron's mi, AxG, ∅ organization.
 *
 * One base weight table is indexed by the current branch word address. Each
 * additional table is indexed by the current branch address XORed with a
 * different, non-overlapping chunk of global branch history. The selected
 * signed weights are summed; because a weight represents a hashed group of
 * history events rather than one history bit, every selected weight receives
 * the same +1/-1 outcome update when training is required.
 *
 * This implements the published prediction/training mechanism at the engine's
 * branch-direction abstraction. It does not model the paper's ahead-pipelined
 * SRAM/adder schedule or claim a particular physical storage/latency point.
 */

import type { BranchInfo } from '../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../core/base/AbstractBranchPredictor.js';
import { validateConfigNumber } from '../../utils/Validation.js';
import { GlobalHistoryPredictor } from '../dynamic/base/GlobalHistoryPredictor.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';

function isPowerOfTwo(value: number): boolean {
    return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}

function getIndexBits(tableSize: number): number {
    return Math.log2(tableSize);
}

function toWordAddress(pc: number): number {
    // MIPS32 instructions are word aligned; use word address, not byte address.
    return (pc >>> 2) >>> 0;
}

/** Metadata and default configuration for the published mi, AxG, ∅ variant. */
export const HASHED_PERCEPTRON_METADATA: PredictorMetadata = {
    id: 'hashed-perceptron',
    displayName: 'Hashed Perceptron (mi, AxG, ∅)',
    family: 'neural',
    description: 'Tarjan–Skadron multi-index hashed perceptron: one PC-indexed base table plus PC-XOR-global-history-chunk tables.',
    implementationStatus: 'complete',
    researchFidelity: 'paper-algorithm-faithful',
    paperReference: 'David Tarjan and Kevin Skadron, Merging Path and Gshare Indexing in Perceptron Branch Prediction, ACM Transactions on Architecture and Code Optimization, 2(3), 280–300, 2005. DOI: 10.1145/1089008.1089011.',
    paper: {
        title: 'Merging Path and Gshare Indexing in Perceptron Branch Prediction',
        authors: ['David Tarjan', 'Kevin Skadron'],
        venue: 'ACM Transactions on Architecture and Code Optimization',
        year: 2005,
        doi: '10.1145/1089008.1089011',
        url: 'https://doi.org/10.1145/1089008.1089011',
        version: 'mi, AxG, ∅ hashed-perceptron organization; algorithm also described in UVA Technical Report CS-2004-38 (December 2004)',
    },
    researchEvidence: [
        {
            sourceKind: 'published-paper',
            result: 'algorithm-level-match',
            url: 'https://libraopen.lib.virginia.edu/downloads/6h440s49d',
            details: 'Implements the published mi, AxG, ∅ indexing: base table index is the branch word address modulo table size; each additional table uses ((globalHistory >> (tableNumber * log2(tableSize))) XOR branchWordAddress) modulo table size. Selected signed weights are summed. Training occurs on a misprediction or |sum| <= theta and increments/decrements every selected weight with saturation. Theta is derived from the number of selected weight tables. Ahead-pipelined SRAM/adder timing is intentionally outside the software direction-prediction API; no author-code event-by-event differential run is claimed.',
        },
        {
            sourceKind: 'author-implementation',
            result: 'not-compared',
            url: 'https://github.com/ChampSim/ChampSim/blob/master/branch/hashed_perceptron/hashed_perceptron.cc',
            details: 'ChampSim explicitly describes its hashed-perceptron implementation as a simplification that combines related ideas from hashed indexing and O-GEHL dynamic threshold adaptation. It is used as a provenance cross-check, not treated as a bit-exact implementation of the Tarjan–Skadron paper.',
        },
    ],
    enabled: true,
    defaultConfig: {
        tableSize: 128,
        historyBits: 28,
        perspectives: 4,
        maxWeight: 31,
    },
    configSchema: [
        {
            key: 'tableSize',
            label: 'Weights per table',
            description: 'Power-of-two number of signed weights in each hashed table.',
            type: 'number',
            defaultValue: 128,
            minimum: 2,
            maximum: 65536,
            integer: true,
        },
        {
            key: 'historyBits',
            label: 'Global history bits',
            description: 'Must contain one complete log2(tableSize)-bit history segment for each history-indexed table. The base PC table does not consume a history segment.',
            type: 'number',
            defaultValue: 28,
            minimum: 2,
            maximum: 128,
            integer: true,
        },
        {
            key: 'perspectives',
            label: 'History-indexed tables',
            description: 'Number of PC-XOR-history tables, excluding the base PC-indexed table.',
            type: 'number',
            defaultValue: 4,
            minimum: 1,
            maximum: 16,
            integer: true,
        },
        {
            key: 'threshold',
            label: 'Training threshold (theta)',
            description: 'Optional override. By default theta is derived from the total number of selected weight tables using the paper perceptron threshold rule.',
            type: 'number',
            minimum: 1,
            maximum: 4096,
            integer: true,
        },
        {
            key: 'maxWeight',
            label: 'Maximum absolute weight',
            description: 'Signed saturating weight limit. The default range [-32, 31] is a six-bit two\'s-complement weight used by this software profile.',
            type: 'number',
            defaultValue: 31,
            minimum: 1,
            maximum: 127,
            integer: true,
        },
    ],
    capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics', 'speculative-recovery'],
    requiredStaticMetadata: [],
    optionalInputs: [],
    limitations: [
        'This catalog ID implements the published mi, AxG, ∅ hashed indexing variant; other multi-index mappings in the paper (mi PG and mi PsG-X) are not selectable under this ID.',
        'The software profile uses MIPS32 word addresses (PC >>> 2) for address indexing because instruction PCs are byte addresses aligned to four bytes. History segment 0 is the most recent log2(tableSize) history bits; subsequent tables use successive, non-overlapping older segments.',
        'The ahead-pipelined weight-fetch and adder schedule is not simulated; this engine exposes direction predictions, not hardware cycle timing.',
        'Table size, history length, table count and weight saturation are configurable; only the default indexing/update mechanism is claimed as algorithm-level faithful.',
        'No event-by-event differential comparison with the author implementation has been performed.',
    ],
};

interface HashedPerceptronState {
    readonly indices: readonly number[];
    readonly score: number;
}

export class HashedPerceptron extends GlobalHistoryPredictor {
    private readonly historyTables: number;
    private readonly indexBits: number;
    private readonly indexMask: number;
    private readonly weights: Int8Array[];
    private readonly threshold: number;
    private readonly maximumWeight: number;
    private readonly minimumWeight: number;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(HASHED_PERCEPTRON_METADATA, config);
        this.historyTables = validateConfigNumber(config, 'perspectives', 4, 1, 16);
        this.indexBits = getIndexBits(this.tableSize);
        if (!isPowerOfTwo(this.tableSize)) {
            throw new RangeError('tableSize must be a power of two.');
        }
        const requiredHistoryBits = this.historyTables * this.indexBits;
        if (this.history.bits < requiredHistoryBits) {
            throw new RangeError(
                `historyBits must be at least ${requiredHistoryBits} for ${this.historyTables} history tables with ${this.indexBits}-bit indexes.`,
            );
        }
        this.indexMask = this.tableSize - 1;
        // Tarjan-Skadron define h as the number of history-indexed tables.
        const paperThreshold = Math.floor(1.93 * this.historyTables + this.historyTables / 2);
        this.threshold = validateConfigNumber(config, 'threshold', paperThreshold, 1, 4096);
        this.maximumWeight = validateConfigNumber(config, 'maxWeight', 31, 1, 127);
        // Signed six-bit reference weights represent [-32, 31]. The configurable
        // positive limit determines the corresponding two's-complement minimum.
        this.minimumWeight = -(this.maximumWeight + 1);
        this.weights = Array.from({ length: this.historyTables + 1 }, () => new Int8Array(this.tableSize));
    }

    protected predictCore(branch: BranchInfo, history: bigint) {
        const wordPc = toWordAddress(branch.pc);
        const indices = new Array<number>(this.historyTables + 1);
        indices[0] = wordPc & this.indexMask;
        let score = this.weights[0]![indices[0]!]!;

        for (let table = 1; table <= this.historyTables; table++) {
            const historyChunk = Number(
                (history >> BigInt((table - 1) * this.indexBits)) & BigInt(this.indexMask),
            );
            const index = (historyChunk ^ wordPc) & this.indexMask;
            indices[table] = index;
            score += this.weights[table]![index]!;
        }

        const taken = score >= 0;
        return {
            taken,
            confidence: Math.min(1, Math.abs(score) / (this.threshold * 2)),
            state: { indices, score } satisfies HashedPerceptronState,
            debugInfo: {
                mapping: 'mi-AxG-empty-extra-input',
                tableCount: this.weights.length,
                historyIndexedTables: this.historyTables,
                historyBitsPerIndex: this.indexBits,
                requiredHistoryBits: this.historyTables * this.indexBits,
                wordPc,
                indices,
                selectedWeights: indices.map((index, table) => this.weights[table]![index]!),
                weightedSum: score,
                threshold: this.threshold,
                trainingRequiredByPaper: Math.abs(score) <= this.threshold,
            },
        };
    }

    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const state = context.state as HashedPerceptronState;
        const predictedTaken = state.score >= 0;
        if (predictedTaken === resolution.actualTaken && Math.abs(state.score) > this.threshold) return;
        const delta = resolution.actualTaken ? 1 : -1;
        for (let table = 0; table < state.indices.length; table++) {
            const row = this.weights[table]!;
            const index = state.indices[table]!;
            row[index] = Math.max(this.minimumWeight, Math.min(this.maximumWeight, row[index]! + delta));
        }
    }

    protected override resetCore(): void {
        this.weights.forEach((table) => table.fill(0));
    }
}
