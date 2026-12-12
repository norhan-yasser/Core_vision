/**
 * Smith Strategy 6 — One-Bit Branch History Table Predictor.
 *
 * This module reproduces Strategy 6 from James E. Smith's 1981 study. The
 * predictor uses a direct-mapped RAM with one outcome bit per entry. The
 * branch instruction's word address modulo the table size selects the entry,
 * (pc >>> 2) % tableSize, as in the simulator's contract. The paper's illustrated
 * configuration uses m = 4, giving sixteen one-bit entries.
 *
 * Prediction:
 * - Read the single bit selected by (pc >>> 2) % tableSize.
 * - Interpret zero as Not Taken and one as Taken.
 *
 * Training:
 * - After the actual branch outcome is known, overwrite the selected bit
 *   with that outcome. There is no hysteresis and no separate history register.
 * - The paper permits initializing the RAM to all zeroes or all ones; this
 *   implementation uses all zeroes, as declared in the default configuration.
 *
 * Scope and limitations:
 * - This is the direction-prediction table described by Strategy 6, not a
 *   complete processor front end or branch-target buffer.
 * - Aliasing is intentional: static branches with the same index share
 *   the same most-recent-outcome bit.
 * - The 16-entry default reproduces the paper's illustrated table size; a
 *   user-selected table size is a parameterized experiment, not that exact
 *   evaluation configuration.
 */

import { AbstractBranchPredictor } from '../../../core/base/AbstractBranchPredictor.js';
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { selectSquashed } from '../../../shared/squash/selectSquashed.js';
import { assertPowerOfTwo, validateConfigNumber } from '../../../utils/Validation.js';

const wordIndex = (pc: number, size: number): number => (pc >>> 2) % size;

/** Metadata and exact default table configuration for Smith Strategy 6. */
export const ONE_BIT_BHT_METADATA: PredictorMetadata = {
    id: 'one-bit-bht',
    displayName: 'One-Bit BHT (Smith Strategy 6)',
    family: 'dynamic',
    description: 'One-bit last-outcome table indexed by (pc >>> 2) % tableSize to match the simulator project contract, not by Smith\'s XOR-folded address hash.',
    implementationStatus: 'complete',
    researchFidelity: 'not-a-paper-reproduction',
    researchEvidence: [{
        sourceKind: 'published-paper', result: 'partial-match',
        url: 'https://www.engineering.iastate.edu/~zzhang/courses/cpre585-f03/reading/smith-isca81-bpred.pdf',
        details: 'Follows the Strategy 6 idea from Smith Figure 7: one last-outcome bit per table entry, overwritten with every resolved outcome, 16 entries by default, all-zero initialization. It diverges from the paper in the index: entries are selected by (pc >>> 2) % tableSize, as the simulator project contract requires, instead of Smith\'s XOR of the low m word-address bits with the next m bits. It is therefore not a reproduction of the paper configuration. No author-code differential run is claimed.',
    }],
    enabled: true,
    defaultConfig: {
        tableSize: 16,
        initialState: 0,
    },
    configSchema: [
        {
            key: 'tableSize',
            label: 'History table entries',
            description: 'Power-of-two number of one-bit RAM entries; the paper figure uses 16 entries.',
            type: 'number',
            defaultValue: 16,
            minimum: 2,
            maximum: 65536,
            integer: true,
        },
        {
            key: 'initialState',
            label: 'Initial history bit',
            description: 'Initial value of every one-bit entry; Smith permits all-zero or all-one initialization.',
            type: 'number',
            defaultValue: 0,
            minimum: 0,
            maximum: 1,
            integer: true,
        },
    ],
    capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics'],
    requiredStaticMetadata: [],
    requiredInputs: ['branch-pc', 'branch-outcome'],
    limitations: [
        'Static branches that collide in (pc >>> 2) % tableSize share one outcome bit.',
        'Changing the default 16-entry table changes the paper evaluation configuration.',
        'The index is (pc >>> 2) % tableSize, required by the simulator project contract; Smith Strategy 6 uses an XOR-folded address hash.',
    ],
    paperReference: 'James E. Smith, A Study of Branch Prediction Strategies, ISCA 1981, Strategy 6, pp. 135–148.',
    paper: {
        title: 'A Study of Branch Prediction Strategies',
        authors: ['James E. Smith'],
        venue: 'Proceedings of the 8th Annual Symposium on Computer Architecture (ISCA)',
        year: 1981,
        url: 'https://www.engineering.iastate.edu/~zzhang/courses/cpre585-f03/reading/smith-isca81-bpred.pdf',
        artifactUrl: 'https://courses.cs.washington.edu/courses/cse548/11au/Smith-A-Study-of-Branch-Prediction-Strategies.pdf',
        version: 'Strategy 6; 16-entry configuration shown in Figure 7',
    },
};

/**
 * Implements Smith Strategy 6 with resolution-time table writes and no
 * speculative table mutation. The abstract lifecycle still tracks dynamic
 * branch IDs so the runner can safely resolve or squash outstanding branches.
 */
export class OneBitBHT extends AbstractBranchPredictor {
    private readonly table: CounterTable;
    private readonly tableSize: number;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(ONE_BIT_BHT_METADATA);
        this.tableSize = validateConfigNumber(config, 'tableSize', 16, 2, 65536);
        assertPowerOfTwo(this.tableSize, 'tableSize');
        const initialState = validateConfigNumber(config, 'initialState', 0, 0, 1);
        this.table = new CounterTable(this.tableSize, 1, initialState);
    }

    predict(branch: BranchInfo) {
        this.validatePredictionRequest(branch);
        const index = wordIndex(branch.pc, this.tableSize);
        const value = this.table.read(index);
        return this.issuePrediction(branch, value === 1, {
            state: { index },
            debugInfo: {
                tableIndex: index,
                historyBit: value,
                indexRule: '(pc >>> 2) % tableSize',
            },
        });
    }

    update(resolution: BranchResolution): void {
        const context = this.validateResolution(resolution);
        const { index } = context.state as { index: number };
        this.table.set(index, resolution.actualTaken ? 1 : 0);
        this.resolvePending(resolution);
    }

    recover(recovery: PredictorRecovery): void {
        this.validateRecovery(recovery);
        this.finishRecovery(recovery);
    }

    reset(): void {
        this.table.reset();
        this.clearPending();
    }

    getState(): { readonly type: 'oneBit'; readonly table: number[] } {
        return { type: 'oneBit', table: Array.from(this.table.snapshot()) };
    }

    squash(dynamicIds: readonly string[]): void {
        for (const context of selectSquashed(this.pendingContextsSnapshot(), dynamicIds)) {
            this.forgetPendingContext(context.branch.dynamicId);
        }
    }
}
