/**
 * Fixed-Length Path Predictor.
 *
 * Implements the published path-address mechanism described in Section 4.2 of
 * Jimenez, "Fast Path-Based Neural Branch Prediction" (MICRO 2003): keep a
 * fixed-length history of recent branch target addresses, rotate each address
 * by its position in that history, XOR the results, and use the hash to index
 * a two-bit saturating-counter table.
 *
 * The software convention used here is a 32-bit cyclic left rotation, with the
 * newest target at position zero. The paper specifies position-dependent
 * rotation and XOR but does not prescribe a source-code-level rotate direction.
 * This is an algorithm-level implementation, not an author-code reproduction.
 *
 * The path history is speculative. Each prediction checkpoints the prior path
 * and appends its predicted next PC. Recovery restores the checkpoint and
 * appends the actual next PC, removing wrong-path targets.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import { getMips32FallThroughAddress } from '../../../core/types/BranchInfo.js';
import { AbstractBranchPredictor, type PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { PredictorInputEvent } from '../../../core/types/PredictorInput.js';
import type { IResearchInputPredictor } from '../../../core/interfaces/IResearchInputPredictor.js';
import { validateConfigNumber } from '../../../utils/Validation.js';

/** Rotates an unsigned 32-bit address left by `amount` bits. */
function rotateLeft32(value: number, amount: number): number {
    const shift = amount & 31;
    const word = value >>> 0;
    if (shift === 0) return word;
    return ((word << shift) | (word >>> (32 - shift))) >>> 0;
}

/** Hashes the newest-first branch-target history using positional rotations. */
export function hashFixedLengthPath(targetAddresses: readonly number[]): number {
    let hash = 0;
    for (let position = 0; position < targetAddresses.length; position++) {
        hash = (hash ^ rotateLeft32(targetAddresses[position] ?? 0, position)) >>> 0;
    }
    return hash >>> 0;
}

/** Metadata and default configuration for the fixed-length path predictor. */
export const PATH_BASED_METADATA: PredictorMetadata = {
    id: 'path-based',
    displayName: 'Fixed-Length Path',
    family: 'dynamic',
    description: 'XOR-hashes recent branch target addresses after position-dependent rotation and predicts with a two-bit counter table.',
    implementationStatus: 'complete',
    researchFidelity: 'paper-algorithm-faithful',
    paperReference: 'Daniel A. Jimenez, Fast Path-Based Neural Branch Prediction, MICRO 2003, Section 4.2 (Branch Predictors Simulated, Fixed-Length Path Predictor).',
    paper: {
        title: 'Fast Path-Based Neural Branch Prediction',
        authors: ['Daniel A. Jimenez'],
        venue: 'Proceedings of the 36th International Symposium on Microarchitecture (MICRO-36)',
        year: 2003,
        url: 'https://websrv.cecs.uci.edu/~papers/micro03/pdf/jimenez-FastPath.pdf',
    },
    researchEvidence: [
        {
            sourceKind: 'published-paper',
            result: 'algorithm-level-match',
            url: 'https://websrv.cecs.uci.edu/~papers/micro03/pdf/jimenez-FastPath.pdf',
            details: 'Implements the Section 4.2 fixed-length path baseline: recent branch target address history, positional address rotations, XOR hash, and a two-bit saturating counter table. The paper does not specify a source-code rotate direction; this implementation uses cyclic left rotation. No author-reference differential test has been run.',
        },
    ],
    enabled: true,
    defaultConfig: {
        tableSize: 256,
        historyBits: 8,
        counterBits: 2,
        initialState: 1,
    },
    configSchema: [
        {
            key: 'tableSize', label: 'Path predictor table size',
            description: 'Number of two-bit counter entries; must be a power of two.',
            type: 'number', defaultValue: 256, minimum: 2, maximum: 65536, integer: true,
        },
        {
            key: 'historyBits', label: 'Fixed path length',
            description: 'Number of recent branch target addresses retained in the path history.',
            type: 'number', defaultValue: 8, minimum: 1, maximum: 64, integer: true,
        },
        {
            key: 'counterBits', label: 'Counter width',
            description: 'Published default is two bits; other widths are configurable experimental variants.',
            type: 'number', defaultValue: 2, minimum: 1, maximum: 8, integer: true,
        },
        {
            key: 'initialState', label: 'Initial counter state',
            description: 'Initial value loaded into every counter-table entry.',
            type: 'number', defaultValue: 1, minimum: 0, maximum: 255, integer: true,
        },
    ],
    capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics', 'speculative-recovery'],
    requiredStaticMetadata: [],
    optionalInputs: ['unconditional-branch-outcome', 'call-stack'],
    limitations: [
        'Uses a fixed path length; the variable-length path predictor requires a profile-selected hash-function number per static branch and is a separate design.',
        'The paper does not specify the software rotate direction for this comparison baseline; this implementation uses 32-bit cyclic left rotation.',
        'The model tracks MIPS conditional branch target/fall-through addresses and optional committed control-transfer targets, but does not model indirect-target prediction.',
        'No differential comparison against the authors\' simulator has been performed.',
    ],
};

export class PathBased extends AbstractBranchPredictor implements IResearchInputPredictor {
    private readonly tableSize: number;
    private readonly counterBits: number;
    private readonly pathLength: number;
    private readonly table: CounterTable;
    /** Newest target first, matching the path-history indexing convention. */
    private readonly targetHistory: number[] = [];

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(PATH_BASED_METADATA);
        this.tableSize = validateConfigNumber(config, 'tableSize', 256, 2, 65536);
        if ((this.tableSize & (this.tableSize - 1)) !== 0) throw new RangeError('tableSize must be a power of two.');
        this.counterBits = validateConfigNumber(config, 'counterBits', 2, 1, 8);
        this.pathLength = validateConfigNumber(config, 'historyBits', 8, 1, 64);
        const initialState = validateConfigNumber(config, 'initialState', 1, 0, (1 << this.counterBits) - 1);
        this.table = new CounterTable(this.tableSize, this.counterBits, initialState);
    }

    /** Adds optional committed control transfers to the architectural path. */
    consumeInput(event: PredictorInputEvent): void {
        if ('committedPath' in event && event.committedPath === false) return;
        if (event.kind === 'unconditional-branch') {
            this.pushTarget(event.targetAddress);
        } else if (event.kind === 'control-flow') {
            // The event includes the resolved destination for calls, returns and indirect jumps.
            this.pushTarget(event.targetAddress);
        }
    }

    predict(branch: BranchInfo) {
        this.validatePredictionRequest(branch);
        const pathSnapshot = this.targetHistory.slice();
        const pathHash = hashFixedLengthPath(pathSnapshot);
        const index = pathHash & (this.tableSize - 1);
        const counter = this.table.read(index);
        const taken = counter >= (1 << (this.counterBits - 1));
        const nextPc = taken
            ? branch.targetAddress
            : (branch.fallThroughAddress ?? getMips32FallThroughAddress(branch.pc));
        this.pushTarget(nextPc);

        return this.issuePrediction(branch, taken, {
            state: { index, pathSnapshot },
            debugInfo: {
                pathHistory: pathSnapshot.map((address) => `0x${address.toString(16)}`),
                pathHash: `0x${pathHash.toString(16)}`,
                pathLength: this.pathLength,
                index,
                counter,
            },
        });
    }

    update(resolution: BranchResolution): void {
        const context = this.validateResolution(resolution);
        this.table.update((context.state as { index: number }).index, resolution.actualTaken);
        this.resolvePending(resolution);
    }

    recover(recovery: PredictorRecovery): void {
        const context = this.validateRecovery(recovery);
        const state = context.state as { index: number; pathSnapshot: number[] };
        this.targetHistory.splice(0, this.targetHistory.length, ...state.pathSnapshot);
        const branch = context.branch;
        const actualNextPc = recovery.actualTaken
            ? branch.targetAddress
            : (branch.fallThroughAddress ?? getMips32FallThroughAddress(branch.pc));
        this.pushTarget(actualNextPc);
        this.finishRecovery(recovery);
    }

    reset(): void {
        this.targetHistory.length = 0;
        this.table.reset();
        this.clearPending();
    }

    private pushTarget(address: number): void {
        this.targetHistory.unshift(address >>> 0);
        if (this.targetHistory.length > this.pathLength) this.targetHistory.length = this.pathLength;
    }
}
