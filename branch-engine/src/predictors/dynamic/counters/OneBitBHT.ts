/**
 * Smith Strategy 6 — One-Bit Branch History Table Predictor.
 *
 * This module reproduces Strategy 6 from James E. Smith's 1981 study. The
 * predictor uses a direct-mapped RAM with one outcome bit per entry. The
 * branch instruction's word address is reduced to an m-bit table index by
 * XORing its low m bits with the next m bits. The paper's illustrated
 * configuration uses m = 4, giving sixteen one-bit entries.
 *
 * Prediction:
 * - Read the single bit selected by the Smith XOR address hash.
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
 * - Aliasing is intentional: static branches with the same hashed index share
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
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { assertPowerOfTwo, validateConfigNumber } from '../../../utils/Validation.js';

/** Metadata and exact default table configuration for Smith Strategy 6. */
export const ONE_BIT_BHT_METADATA: PredictorMetadata = {
    id: 'one-bit-bht',
    displayName: 'One-Bit BHT (Smith Strategy 6)',
    family: 'dynamic',
    description: 'One-bit last-outcome table indexed by Smith\'s XOR-folded branch-address hash.',
    implementationStatus: 'complete',
    researchFidelity: 'paper-configuration-faithful',
    researchEvidence: [{
        sourceKind: 'published-paper', result: 'matches',
        url: 'https://www.engineering.iastate.edu/~zzhang/courses/cpre585-f03/reading/smith-isca81-bpred.pdf',
        details: 'The 16-entry default is the Strategy 6 illustration in Smith Figure 7. The table uses one last-outcome bit per hashed branch address; the paper permits all-zero or all-one initialization, and this implementation selects all-zero. No author-code differential run is claimed.',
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
        'Static branches that collide in the address hash share one outcome bit.',
        'Changing the default 16-entry table changes the paper evaluation configuration.',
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
        const index = Indexing.smithXor(branch.pc, this.tableSize);
        const value = this.table.read(index);
        return this.issuePrediction(branch, value === 1, {
            state: { index },
            debugInfo: {
                tableIndex: index,
                historyBit: value,
                hash: 'low-m-word-address-bits XOR next-m-word-address-bits',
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
}
