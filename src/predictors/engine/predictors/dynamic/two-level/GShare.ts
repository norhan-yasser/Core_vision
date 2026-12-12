/**
 * GShare - Global-History XOR Predictor
 *
 * Combines the branch address with the current global-history value using XOR
 * to select one entry in a shared pattern-history table. The PC contribution
 * distinguishes branches that have the same recent global history, while the
 * history contribution lets the same branch use different counters in
 * different execution contexts.
 *
 * Organization:
 * - Global History Register (GHR): records the outcomes of recent branches.
 * - Shared PHT: indexed by a PC-derived value XORed with the GHR bits.
 *
 * Prediction: The selected saturating counter determines Taken or Not Taken.
 * Update: Train that counter with the resolved outcome; the global history
 * lifecycle records the new direction and restores speculative state on recovery.
 *
 * Note: XOR hashing changes the aliasing pattern; it does not eliminate aliasing.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { GlobalHistoryPredictor } from '../base/GlobalHistoryPredictor.js';
import { selectSquashed } from '../../../shared/squash/selectSquashed.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';

/**
 * Metadata and default configuration for GShare.
 */
export const GSHARE_METADATA: PredictorMetadata = {
    id: "gshare",
    displayName: "GShare",
    family: "dynamic",
    description: "XORs a PC-derived index with global branch history.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [{
        sourceKind: 'published-paper', result: 'algorithm-level-match',
        url: 'https://www.ece.ucdavis.edu/~akella/270W05/mcfarling93combining.pdf',
        details: 'Implements McFarling’s GShare index: XOR the aligned branch PC with the global history to select a shared PHT counter. The default 256-entry table and 8-bit history are a software profile rather than a claim to reproduce a particular benchmark budget; the original GShare history is based on conditional branch outcomes.',
    }],
    enabled: true,
    defaultConfig: {
        tableSize: 256,
        historyBits: 8,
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
            defaultValue: 8,
            minimum: 1,
            maximum: 128,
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
    requiredInputs: ['branch-pc', 'branch-outcome'],
    limitations: [
        'The default 256-entry PHT and eight-bit GHR are a configurable project baseline, not a claim to reproduce a specific McFarling benchmark budget.',
        'This module implements the GShare indexing/prediction mechanism, not McFarling’s complete set of combining predictors.',
    ],
    paperReference: 'Scott McFarling, Combining Branch Predictors, WRL Technical Note TN-36, June 1993.',
    paper: {
        title: 'Combining Branch Predictors',
        authors: ['Scott McFarling'],
        venue: 'Digital Western Research Laboratory, WRL Technical Note TN-36',
        year: 1993,
        url: 'https://www.ece.ucdavis.edu/~akella/270W05/mcfarling93combining.pdf',
        artifactUrl: 'https://www.rose-hulman.edu/Class/ee/yoder/ece332/Papers/02%20Combining%20Branch%20Predictors%20McFarling.pdf',
        version: 'GShare global-history XOR indexing mechanism',
    }
};

export class GShare extends GlobalHistoryPredictor {
    private readonly table: CounterTable;
    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(GSHARE_METADATA, config);
        this.table = new CounterTable(this.tableSize, this.counterBits, Number(config.initialState ?? GSHARE_METADATA.defaultConfig.initialState));
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo, history: bigint) {
        const index = Indexing.gshare(branch.pc, history, this.tableSize);
        const counter = this.table.read(index);
        return {
            taken: counter >= (1 << (this.counterBits - 1)),
            state: {
                index,
            },
            debugInfo: {
                pcIndex: Indexing.pc(branch.pc, this.tableSize),
                globalHistory: history.toString(2).padStart(this.history.bits, '0'),
                xorIndex: index,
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

    getState(): { readonly type: 'gshare'; readonly ghr: number; readonly historyBits: number; readonly table: number[] } {
        return {
            type: 'gshare',
            ghr: Number(this.history.value),
            historyBits: this.history.bits,
            table: Array.from(this.table.snapshot()),
        };
    }

    squash(dynamicIds: readonly string[]): void {
        const squashed = selectSquashed(this.pendingContextsSnapshot(), dynamicIds);
        const [oldest] = squashed;
        if (oldest) this.history.restore(oldest.checkpoint as bigint);
        for (const context of squashed) this.forgetPendingContext(context.branch.dynamicId);
    }
}
