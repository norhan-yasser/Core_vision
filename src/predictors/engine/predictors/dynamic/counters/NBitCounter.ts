/**
 * Smith Strategy 7 — N-bit two's-complement saturating-counter predictor.
 *
 * This is the address-hashed RAM counter strategy from James E. Smith,
 * "A Study of Branch Prediction Strategies" (ISCA 1981), Strategy 7.
 * A branch address is hashed to an m-bit table index by XORing the low m
 * word-address bits with the next m bits. The selected n-bit two's-complement
 * counter predicts Taken when its sign bit is zero (signed value >= 0), and
 * Not-Taken when its sign bit is one. Taken increments the signed counter;
 * Not-Taken decrements it, with saturation at the representable limits.
 *
 * The one-bit case is the special case described by Smith as Strategy 6 and
 * is intentionally excluded here because this project exposes it separately
 * as OneBitBHT. Configurable widths 2..8 are software profiles of Strategy 7.
 */
import { AbstractBranchPredictor, type PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { validateConfigNumber } from '../../../utils/Validation.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';

export const N_BIT_COUNTER_METADATA: PredictorMetadata = {
    id: 'n-bit-counter',
    displayName: 'N-Bit Counter (Smith Strategy 7)',
    family: 'dynamic',
    description: 'Smith Strategy 7: an address-hashed RAM of configurable-width signed two\'s-complement saturating counters.',
    implementationStatus: 'complete',
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [{
        sourceKind: 'published-paper',
        result: 'algorithm-level-match',
        url: 'https://american.cs.ucdavis.edu/academic/readings/papers/smith-branch.pdf',
        details: 'Uses Smith Strategy 7 signed two\'s-complement counters, predicts from the sign bit, increments on Taken and decrements on Not-Taken with saturation, and uses the paper\'s low-m-bit XOR next-m-bit PC hash. The default is a selected 16-entry, 3-bit profile; table size and counter width remain configurable.',
    }],
    enabled: true,
    defaultConfig: {
        tableSize: 16,
        counterBits: 3,
        initialState: 0,
    },
    configSchema: [
        {
            key: 'tableSize',
            label: 'Counter table entries',
            description: 'Power-of-two RAM entries; the address is hashed using Smith\'s low-m XOR next-m address bits.',
            type: 'number',
            defaultValue: 16,
            minimum: 2,
            maximum: 65536,
            integer: true,
        },
        {
            key: 'counterBits',
            label: 'Signed counter width',
            description: 'Two\'s-complement width. Smith evaluated 2-bit and 3-bit counters; this implementation permits 2..8 bits.',
            type: 'number',
            defaultValue: 3,
            minimum: 2,
            maximum: 8,
            integer: true,
        },
        {
            key: 'initialState',
            label: 'Initial signed counter value',
            description: 'Smith Strategy 7 initializes counters to zero. Other values are explicit software experiments.',
            type: 'number',
            defaultValue: 0,
            minimum: -128,
            maximum: 127,
            integer: true,
        },
    ],
    capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics'],
    requiredStaticMetadata: [],
    paperReference: 'James E. Smith, A Study of Branch Prediction Strategies, 8th Annual International Symposium on Computer Architecture (ISCA), 1981, pp. 135–148, Strategy 7.',
    paper: {
        title: 'A Study of Branch Prediction Strategies',
        authors: ['James E. Smith'],
        venue: '8th Annual International Symposium on Computer Architecture (ISCA)',
        year: 1981,
        url: 'https://american.cs.ucdavis.edu/academic/readings/papers/smith-branch.pdf',
    },
    limitations: [
        'This is a software model of Smith Strategy 7; it does not model RAM timing, banking, or hardware port conflicts.',
        'The default 16-entry, 3-bit point is a reproducible published strategy profile, not a claim that this was the best configuration for every workload.',
        'The one-bit special case (Smith Strategy 6) is represented separately by OneBitBHT.',
    ],
};

interface NBitState {
    readonly index: number;
}

export class NBitCounter extends AbstractBranchPredictor {
    private readonly tableSize: number;
    private readonly counterBits: number;
    private readonly minimum: number;
    private readonly maximum: number;
    private readonly initialState: number;
    private readonly counters: Int8Array;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(N_BIT_COUNTER_METADATA);
        this.tableSize = validateConfigNumber(config, 'tableSize', 16, 2, 65536);
        if ((this.tableSize & (this.tableSize - 1)) !== 0) {
            throw new RangeError('tableSize must be a power of two.');
        }
        this.counterBits = validateConfigNumber(config, 'counterBits', 3, 2, 8);
        this.minimum = -(2 ** (this.counterBits - 1));
        this.maximum = (2 ** (this.counterBits - 1)) - 1;
        this.initialState = validateConfigNumber(config, 'initialState', 0, this.minimum, this.maximum);
        this.counters = new Int8Array(this.tableSize);
        this.counters.fill(this.initialState);
    }

    predict(branch: BranchInfo) {
        this.validatePredictionRequest(branch);
        const index = Indexing.smithXor(branch.pc, this.tableSize);
        const counter = this.counters[index] ?? 0;
        return this.issuePrediction(branch, counter >= 0, {
            state: { index } satisfies NBitState,
            debugInfo: {
                tableIndex: index,
                counter,
                counterBits: this.counterBits,
                signBit: counter < 0 ? 1 : 0,
                minimum: this.minimum,
                maximum: this.maximum,
                indexFunction: 'smith-low-m-xor-next-m-word-address-bits',
            },
        });
    }

    update(resolution: BranchResolution): void {
        const context = this.validateResolution(resolution);
        const { index } = context.state as NBitState;
        const current = this.counters[index] ?? 0;
        const next = resolution.actualTaken
            ? Math.min(this.maximum, current + 1)
            : Math.max(this.minimum, current - 1);
        this.counters[index] = next;
        this.resolvePending(resolution);
    }

    recover(recovery: PredictorRecovery): void {
        this.validateRecovery(recovery);
        // Strategy 7 has no speculative history; the resolved branch was
        // trained exactly once in update(), and recovery only discards contexts.
        this.finishRecovery(recovery);
    }

    reset(): void {
        this.counters.fill(this.initialState);
        this.clearPending();
    }
}
