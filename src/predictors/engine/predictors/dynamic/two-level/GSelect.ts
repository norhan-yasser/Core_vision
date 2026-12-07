/**
 * GSelect - Global-History Concatenation Predictor
 *
 * Forms a pattern-table index by concatenating selected branch-address bits
 * with global-history bits. The resulting index explicitly retains portions
 * of both sources rather than mixing them with the XOR operation used by
 * GShare. A shared PHT then records the direction associated with each combined
 * address/history pattern.
 *
 * Organization:
 * - Global History Register (GHR): records recent branch outcomes.
 * - Shared PHT: indexed by the combined PC and GHR bit fields.
 *
 * Prediction: The selected saturating counter supplies Taken or Not Taken.
 * Update: The selected counter is trained with the actual branch outcome, and
 * the global history is advanced by the predictor base class.
 *
 * Trade-off: Concatenation preserves the selected fields, but allocates index
 * space to their combinations and can still experience table aliasing.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { GlobalHistoryPredictor } from '../base/GlobalHistoryPredictor.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';

/**
 * Metadata and default configuration for GSelect.
 */
export const GSELECT_METADATA: PredictorMetadata = {
    id: "gselect",
    displayName: "GSelect",
    family: "dynamic",
    description: "Concatenates selected global-history and PC index bits.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [{
        sourceKind: 'published-paper', result: 'algorithm-level-match',
        url: 'https://course.ece.cmu.edu/~ece740/f13/lib/exe/fetch.php?media=mcfarling1993.pdf',
        details: 'Implements McFarling’s GSelect indexing: concatenate low-order aligned branch-address bits with low-order conditional global-history bits. The default 4/4 split is the paper’s illustrative configuration, not a universal split requirement.',
    }],
    paperReference: 'Scott McFarling, Combining Branch Predictors, WRL Technical Note TN-36, June 1993, Section 6 (global-history and branch-address index selection).',
    paper: { title: 'Combining Branch Predictors', authors: ['Scott McFarling'], venue: 'Digital Western Research Laboratory, WRL Technical Note TN-36', year: 1993, url: 'https://course.ece.cmu.edu/~ece740/f13/lib/exe/fetch.php?media=mcfarling1993.pdf', version: 'GSelect concatenation of low-order aligned PC bits and global-history bits; default 4/4 split for a 256-entry PHT' },
    enabled: true,
    defaultConfig: {
        tableSize: 256,
        historyBits: 4,
        pcIndexBits: 4,
        counterBits: 2,
        initialState: 3
    },
    configSchema: [
        {
            key: "tableSize",
            label: "Base table size",
            description: "Number of PC-indexed entries; must be a power of two.",
            type: "number",
            defaultValue: 256,
            minimum: 2,
            maximum: 65536,
            integer: true
        },
        {
            key: "historyBits",
            label: "History bits",
            description: "Number of direction-history bits. BigInt-backed histories are supported.",
            type: "number",
            defaultValue: 4,
            minimum: 1,
            maximum: 128,
            integer: true
        },
        {
            key: "pcIndexBits",
            label: "PC index bits",
            description: "Number of low-order word-PC bits concatenated with the global-history bits. The default 256-entry configuration uses a 4/4 split.",
            type: "number",
            defaultValue: 4,
            minimum: 1,
            maximum: 15,
            integer: true
        },
        {
            key: "counterBits",
            label: "Counter bits",
            description: "Width of each saturating counter.",
            type: "number",
            defaultValue: 2,
            minimum: 1,
            maximum: 8,
            integer: true
        },
        {
            key: "initialState",
            label: "Initial counter state",
            description: "Initial value loaded into every counter-table entry.",
            type: "number",
            defaultValue: 3,
            minimum: 0,
            maximum: 255,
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
    limitations: [
        'The default 4/4 split is McFarling’s illustrative GSelect example for a 256-entry PHT; other splits are parameterized variants.',
        'The model implements the direction table and conditional-branch global history, not the full processor fetch pipeline or target prediction.',
    ]
};

export class GSelect extends GlobalHistoryPredictor {
    private readonly table: CounterTable;
    private readonly pcIndexBits: number;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(GSELECT_METADATA, config);
        const totalIndexBits = Math.log2(this.tableSize);
        const pcIndexBits = Number(config.pcIndexBits ?? GSELECT_METADATA.defaultConfig.pcIndexBits);
        if (!Number.isInteger(pcIndexBits) || pcIndexBits < 1 || pcIndexBits >= totalIndexBits) {
            throw new RangeError(`pcIndexBits must be between 1 and ${totalIndexBits - 1} for this table size.`);
        }
        const selectedHistoryBits = totalIndexBits - pcIndexBits;
        if (this.history.bits < selectedHistoryBits) {
            throw new RangeError(`historyBits must be at least ${selectedHistoryBits} for this table size and PC/history split.`);
        }
        this.pcIndexBits = pcIndexBits;
        this.table = new CounterTable(this.tableSize, this.counterBits, Number(config.initialState ?? GSELECT_METADATA.defaultConfig.initialState));
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo, history: bigint) {
        const index = Indexing.gselect(branch.pc, history, this.tableSize, this.pcIndexBits);
        const counter = this.table.read(index);
        return {
            taken: counter >= (1 << (this.counterBits - 1)),
            state: {
                index,
            },
            debugInfo: {
                pcIndex: Indexing.pc(branch.pc, this.tableSize),
                globalHistory: history.toString(2).padStart(this.history.bits, '0'),
                concatenatedIndex: index,
                pcIndexBits: this.pcIndexBits,
                historyIndexBits: Math.log2(this.tableSize) - this.pcIndexBits,
                counter,
            },
        };
    }

    /** Updates the predictor state using the actual branch outcome. */
    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const actualTaken = resolution.actualTaken;
        this.table.update((context.state as { index: number }).index, actualTaken);
    }

    /** Restores predictor-specific tables and state to their initial values. */
    protected override resetCore(): void {
        this.table.reset();
    }
}
