/**
 * McFarling's conventional two-bit bimodal predictor.
 *
 * A low-order word-PC index selects an unsigned 2-bit saturating counter.
 * The counter ranges from 0 (strongly Not-Taken) through 3 (strongly Taken),
 * increments on Taken, decrements on Not-Taken, and predicts from its MSB.
 * McFarling's experimental initialization sets every counter as if all prior
 * branches had been Taken, i.e. state 3.
 *
 * This is intentionally distinct from Smith Strategy 7: the latter uses
 * signed two's-complement counters and an XOR-folded address hash and is
 * implemented by NBitCounter.
 */
import { AbstractBranchPredictor } from '../../../core/base/AbstractBranchPredictor.js';
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { selectSquashed } from '../../../shared/squash/selectSquashed.js';
import { assertPowerOfTwo, validateConfigNumber } from '../../../utils/Validation.js';

export const BIMODAL_2BIT_METADATA: PredictorMetadata = {
    id: 'bimodal-2bit',
    displayName: 'Bimodal (2-bit saturating counters)',
    family: 'dynamic',
    description: 'PC-indexed unsigned two-bit saturating counters; prediction is the counter MSB.',
    implementationStatus: 'complete',
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [{
        sourceKind: 'published-paper',
        result: 'algorithm-level-match',
        url: 'https://bpb-us-e1.wpmucdn.com/sites.gatech.edu/dist/8/175/files/2015/08/mcfarling1993.pdf',
        details: 'Matches McFarling 1993 Section 3: low-order PC bits index 2-bit saturating counters, taken increments, not-taken decrements, MSB selects direction, and counters start in the taken state for the reported experiments.',
    }],
    enabled: true,
    defaultConfig: { tableSize: 256, counterBits: 2, initialState: 3 },
    configSchema: [
        { key: 'tableSize', label: 'Counter table entries', description: 'Power-of-two number of PC-indexed counters.', type: 'number', defaultValue: 256, minimum: 2, maximum: 65536, integer: true },
        { key: 'initialState', label: 'Initial counter state', description: 'Unsigned 2-bit state: 0 strongly NT, 1 weakly NT, 2 weakly T, 3 strongly T. McFarling uses 3.', type: 'number', defaultValue: 3, minimum: 0, maximum: 3, integer: true },
    ],
    capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics'],
    requiredStaticMetadata: [],
    requiredInputs: ['branch-pc', 'branch-outcome'],
    limitations: [
        'The default 256-entry table is a reproducible software profile, not a claim that this is the only or best hardware budget.',
        'Branches whose low-order word-PC bits collide share a counter; no tags or history register are used.',
    ],
    paperReference: 'Scott McFarling, Combining Branch Predictors, WRL Technical Note TN-36, 1993, Section 3.',
    paper: {
        title: 'Combining Branch Predictors',
        authors: ['Scott McFarling'],
        venue: 'Digital Western Research Laboratory, WRL Technical Note TN-36',
        year: 1993,
        url: 'https://bpb-us-e1.wpmucdn.com/sites.gatech.edu/dist/8/175/files/2015/08/mcfarling1993.pdf',
        version: 'Section 3 Bimodal; low-order PC index and unsigned 2-bit saturating counters',
    },
};

export class Bimodal2Bit extends AbstractBranchPredictor {
    private readonly table: CounterTable;
    private readonly tableSize: number;
    private readonly initialState: number;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(BIMODAL_2BIT_METADATA);
        this.tableSize = validateConfigNumber(config, 'tableSize', 256, 2, 65536);
        assertPowerOfTwo(this.tableSize, 'tableSize');
        this.initialState = validateConfigNumber(config, 'initialState', 3, 0, 3);
        this.table = new CounterTable(this.tableSize, 2, this.initialState);
    }

    predict(branch: BranchInfo) {
        this.validatePredictionRequest(branch);
        const index = Indexing.pc(branch.pc, this.tableSize);
        const counter = this.table.read(index);
        return this.issuePrediction(branch, counter >= 2, {
            state: { index },
            debugInfo: {
                tableIndex: index,
                counter,
                counterBits: counter.toString(2).padStart(2, '0'),
                predictionRule: 'most-significant-bit',
                indexRule: 'low-order word-PC bits',
            },
        });
    }

    update(resolution: BranchResolution): void {
        const context = this.validateResolution(resolution);
        const { index } = context.state as { index: number };
        this.table.update(index, resolution.actualTaken);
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

    getState(): { readonly type: 'twoBit'; readonly table: number[] } {
        return { type: 'twoBit', table: Array.from(this.table.snapshot()) };
    }

    squash(dynamicIds: readonly string[]): void {
        for (const context of selectSquashed(this.pendingContextsSnapshot(), dynamicIds)) {
            this.forgetPendingContext(context.branch.dynamicId);
        }
    }
}
