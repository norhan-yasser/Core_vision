/**
 * GEHL baseline implementation shared by GEHL-family predictors.
 *
 * T0 is indexed by the branch address alone. Every later table is indexed by
 * the branch word address XORed with the XOR-folded, table-specific suffix of
 * global branch history. The published M/2 bias is added to the sum of selected signed counters; GEHL learns
 * all selected counters on a miss or a low-margin prediction.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import { pcWordAddress, foldHistory } from '../../../utils/BitUtils.js';
import { validateConfigNumber } from '../../../utils/Validation.js';
import { GlobalHistoryPredictor, type PredictionDecision } from '../../dynamic/base/GlobalHistoryPredictor.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';

export interface GehlState {
    readonly indices: readonly number[];
    readonly score: number;
}

/** Shared GEHL counter tables, geometric history organization and update rule. */
export abstract class GehlBase extends GlobalHistoryPredictor {
    protected readonly historyLengths: number[];
    protected readonly tables: Int8Array[];
    protected readonly counterLimit: number;
    protected readonly threshold: number;
    protected readonly indexBits: number;

    protected constructor(metadata: PredictorMetadata, config: Readonly<Record<string, unknown>> = {}, optimized = false) {
        super(metadata, config);
        const banks = validateConfigNumber(
            config,
            'historyTables',
            Number(metadata.defaultConfig.historyTables ?? 8),
            4,
            8,
        );
        if (this.counterBits < 2) throw new RangeError('GEHL signed counters require at least 2 bits.');
        this.counterLimit = (1 << (this.counterBits - 1)) - 1;
        this.threshold = validateConfigNumber(config, 'trainingThreshold', optimized ? 8 : banks, 0, 255);
        this.indexBits = Math.log2(this.tableSize);
        if (!Number.isInteger(this.indexBits)) throw new RangeError('GEHL tableSize must be a power of two.');

        // Seznec's canonical eight-component geometric example is
        // [0, 2, 4, 8, 16, 32, 64, 128]. T0 has no history input.
        this.historyLengths = Array.from({ length: banks }, (_, bank) => bank === 0 ? 0 : 2 ** bank);
        const largestHistory = this.historyLengths[this.historyLengths.length - 1] ?? 0;
        if (largestHistory > this.history.bits) {
            throw new RangeError(`GEHL needs ${largestHistory} history bits for ${banks} banks; historyBits is ${this.history.bits}.`);
        }
        this.tables = this.historyLengths.map(() => new Int8Array(this.tableSize));
    }

    protected predictCore(branch: BranchInfo, history: bigint): PredictionDecision {
        const wordPc = pcWordAddress(branch.pc);
        const indices = this.historyLengths.map((length, bank) => {
            if (bank === 0) return wordPc & (this.tableSize - 1);
            const folded = foldHistory(history, length, this.indexBits);
            return (wordPc ^ folded) & (this.tableSize - 1);
        });
        // Seznec's published score is S = M/2 + sum(C_i).
        const score = indices.length / 2 + indices.reduce((sum, index, bank) => sum + (this.tables[bank]?.[index] ?? 0), 0);
        return {
            taken: score >= 0,
            confidence: Math.min(1, Math.abs(score) / (this.historyLengths.length * Math.max(1, this.counterLimit))),
            state: { indices, score } satisfies GehlState,
            debugInfo: {
                algorithm: 'GEHL',
                historyLengths: this.historyLengths,
                indices,
                score,
                counterBits: this.counterBits,
                counterRange: [-(this.counterLimit + 1), this.counterLimit],
                trainingThreshold: this.threshold,
                t0AddressOnly: true,
                indexing: 'word-PC XOR XOR-folded table-specific global history',
            },
        };
    }

    protected updateCore(_context: PendingPredictionContext, resolution: BranchResolution): void {
        const state = _context.state as GehlState;
        const correct = (state.score >= 0) === resolution.actualTaken;
        if (correct && Math.abs(state.score) >= this.threshold) return;
        const direction = resolution.actualTaken ? 1 : -1;
        for (let bank = 0; bank < state.indices.length; bank++) {
            const table = this.tables[bank]!;
            const index = state.indices[bank]!;
            table[index] = Math.max(-(this.counterLimit + 1), Math.min(this.counterLimit, table[index]! + direction));
        }
    }

    protected override resetCore(): void {
        this.tables.forEach((table) => table.fill(0));
    }
}
