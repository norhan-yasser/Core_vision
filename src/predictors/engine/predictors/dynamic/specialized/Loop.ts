/**
 * Loop Termination Predictor (LTP) — Sherwood & Calder, ISHPC 2000.
 *
 * This implementation models the published Loop Termination Buffer (LTB):
 * a 32-entry fully-associative side table holding a full 32-bit branch-PC tag,
 * speculative and non-speculative taken-iteration counters, a trip count and
 * a one-bit confidence flag. The LTB overrides a primary direction predictor
 * only when the current speculative iteration equals a previously learned
 * trip count and that trip count has repeated.
 *
 * The paper identifies loop branches by negative displacement. For MIPS32,
 * this is derived from targetAddress - (PC + 4), so no compiler metadata is
 * required. A Bimodal 2-bit table is used as the primary predictor in this
 * standalone package; it remains in control unless the LTB is confident.
 *
 * The paper does not specify a full-table replacement algorithm. This model
 * uses deterministic round-robin replacement and documents it as a software
 * policy rather than presenting it as part of the published algorithm.
 */

import { AbstractBranchPredictor, type PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import { getMips32FallThroughAddress } from '../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { validateConfigNumber } from '../../../utils/Validation.js';

interface LoopTerminationEntry {
    valid: boolean;
    /** Full MIPS32 address of the loop branch. */
    tag: number;
    /** Number of predicted taken iterations currently on the speculative path. */
    speculativeIterations: number;
    /** Number of architecturally resolved taken iterations in the current loop. */
    nonSpeculativeIterations: number;
    /** Number of consecutive taken outcomes in the last completed loop. */
    tripCount: number;
    /** Set when the last completed loop had the same trip count as the stored trip count. */
    confident: boolean;
}

interface LoopPredictionState {
    readonly tag: number;
    readonly primaryIndex: number;
    readonly primaryPrediction: boolean;
    readonly loopBranch: boolean;
    readonly ltbHit: boolean;
    readonly ltbOverride: boolean;
}

const DEFAULT_LTB_ENTRIES = 32;
const DEFAULT_ITERATION_BITS = 10;

function isBackwardConditionalBranch(branch: BranchInfo): boolean {
    const fallThrough = branch.fallThroughAddress ?? getMips32FallThroughAddress(branch.pc);
    // The MIPS branch displacement is signed; this comparison is wrap-safe
    // for the short PC-relative branch range.
    return ((branch.targetAddress - fallThrough) | 0) < 0;
}

function makeEmptyEntry(): LoopTerminationEntry {
    return {
        valid: false,
        tag: 0,
        speculativeIterations: 0,
        nonSpeculativeIterations: 0,
        tripCount: 0,
        confident: false,
    };
}

export const LOOP_METADATA: PredictorMetadata = {
    id: 'loop',
    displayName: 'Loop Termination Buffer',
    family: 'dynamic',
    description: 'Sherwood-Calder Loop Termination Buffer (LTB) over a Bimodal primary predictor; learns repeated backward-branch trip counts and overrides only confident loop exits.',
    implementationStatus: 'complete',
    researchFidelity: 'paper-algorithm-faithful',
    paperReference: 'Timothy Sherwood and Brad Calder, Loop Termination Prediction, Proceedings of the 3rd International Symposium on High Performance Computing (ISHPC 2000), 2000.',
    paper: {
        title: 'Loop Termination Prediction',
        authors: ['Timothy Sherwood', 'Brad Calder'],
        venue: 'Proceedings of the 3rd International Symposium on High Performance Computing (ISHPC 2000)',
        year: 2000,
        url: 'https://sites.cs.ucsb.edu/~sherwood/pubs/ISHPC-loopterm.pdf',
    },
    researchEvidence: [
        {
            sourceKind: 'published-paper',
            result: 'algorithm-level-match',
            url: 'https://sites.cs.ucsb.edu/~sherwood/pubs/ISHPC-loopterm.pdf',
            details: 'Implements the paper LTB fields and behavior: 32 fully-associative entries by default, 32-bit PC tags, 10-bit speculative/non-speculative iteration counts, 10-bit trip count, one-bit confidence, backwards-branch filtering, insertion on a default-predictor misprediction, confident termination override, and non-speculative recovery. The paper does not specify full-buffer replacement; this implementation uses deterministic round-robin replacement. The package uses Bimodal as its selected primary predictor.',
        },
    ],
    enabled: true,
    defaultConfig: {
        tableSize: 256,
        counterBits: 2,
        initialState: 2,
        ltbEntries: DEFAULT_LTB_ENTRIES,
        iterationBits: DEFAULT_ITERATION_BITS,
    },
    configSchema: [
        {
            key: 'tableSize', label: 'Primary Bimodal table size',
            description: 'Number of 2-bit primary direction counters; must be a power of two.',
            type: 'number', defaultValue: 256, minimum: 2, maximum: 65536, integer: true,
        },
        {
            key: 'ltbEntries', label: 'Loop Termination Buffer entries',
            description: 'Published LTB default is 32 fully-associative entries; other sizes are software experiments.',
            type: 'number', defaultValue: DEFAULT_LTB_ENTRIES, minimum: 1, maximum: 256, integer: true,
        },
        {
            key: 'iterationBits', label: 'Iteration counter width',
            description: 'Published LTB uses 10-bit SpecIter, NonSpec and Trip fields.',
            type: 'number', defaultValue: DEFAULT_ITERATION_BITS, minimum: 1, maximum: 16, integer: true,
        },
        {
            key: 'initialState', label: 'Primary counter initial state',
            description: 'Initial value for each 2-bit primary Bimodal counter. State 2 is weakly Taken.',
            type: 'number', defaultValue: 2, minimum: 0, maximum: 3, integer: true,
        },
    ],
    capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics', 'speculative-recovery'],
    requiredStaticMetadata: [],
    optionalInputs: [],
    limitations: [
        'The published design classifies loop branches by negative branch displacement. The engine derives this from the MIPS32 branch target and PC + 4.',
        'The paper specifies a 32-entry fully-associative LTB but does not specify full-buffer replacement; this software model uses deterministic round-robin replacement.',
        'Bimodal is the selected primary predictor for this package; the paper evaluates the LTB over primary predictors including Bimodal/GShare meta-predictors and a local/global chooser.',
        'The 10-bit published counters cannot exactly represent loops longer than 1023 taken iterations.',
        'No event-by-event differential run against the original ATOM simulator has been performed.',
    ],
};

export class Loop extends AbstractBranchPredictor {
    private readonly primary: CounterTable;
    private readonly primarySize: number;
    private readonly entries: LoopTerminationEntry[];
    private readonly iterationMask: number;
    private replacementCursor = 0;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(LOOP_METADATA);
        this.primarySize = validateConfigNumber(config, 'tableSize', 256, 2, 65536);
        if ((this.primarySize & (this.primarySize - 1)) !== 0) {
            throw new RangeError('tableSize must be a power of two.');
        }
        const counterBits = validateConfigNumber(config, 'counterBits', 2, 2, 2);
        const initialState = validateConfigNumber(config, 'initialState', 2, 0, 3);
        const ltbEntries = validateConfigNumber(config, 'ltbEntries', DEFAULT_LTB_ENTRIES, 1, 256);
        const iterationBits = validateConfigNumber(config, 'iterationBits', DEFAULT_ITERATION_BITS, 1, 16);
        this.iterationMask = (1 << iterationBits) - 1;
        this.primary = new CounterTable(this.primarySize, counterBits, initialState);
        this.entries = Array.from({ length: ltbEntries }, makeEmptyEntry);
    }

    predict(branch: BranchInfo) {
        this.validatePredictionRequest(branch);
        const tag = branch.pc >>> 0;
        const primaryIndex = Indexing.pc(branch.pc, this.primarySize);
        const primaryPrediction = this.primary.predictsTaken(primaryIndex);
        const loopBranch = isBackwardConditionalBranch(branch);
        const entryIndex = loopBranch ? this.findEntry(tag) : -1;
        const entry = entryIndex >= 0 ? this.entries[entryIndex]! : undefined;
        const terminationCandidate = entry !== undefined
            && entry.tripCount > 0
            && entry.speculativeIterations === entry.tripCount;
        const ltbOverride = terminationCandidate && entry?.confident === true;
        const taken = ltbOverride ? false : primaryPrediction;

        // SpecIter counts predicted Taken loop-branch instances on the current
        // path. The terminating Not-Taken prediction does not advance it.
        if (entry !== undefined && taken) {
            entry.speculativeIterations = Math.min(this.iterationMask, entry.speculativeIterations + 1);
        }

        return this.issuePrediction(branch, taken, {
            state: {
                tag,
                primaryIndex,
                primaryPrediction,
                loopBranch,
                ltbHit: entry !== undefined,
                ltbOverride,
            } satisfies LoopPredictionState,
            confidence: ltbOverride ? 1 : 0.5,
            debugInfo: {
                primaryPrediction,
                loopBranch,
                ltbHit: entry !== undefined,
                ltbOverride,
                ltbIndex: entryIndex >= 0 ? entryIndex : null,
                speculativeIterations: entry?.speculativeIterations ?? null,
                nonSpeculativeIterations: entry?.nonSpeculativeIterations ?? null,
                tripCount: entry?.tripCount ?? null,
                confident: entry?.confident ?? false,
                ltbEntries: this.entries.filter((candidate) => candidate.valid).length,
            },
        });
    }

    update(resolution: BranchResolution): void {
        const context = this.validateResolution(resolution);
        const state = context.state as LoopPredictionState;
        const actualTaken = resolution.actualTaken;
        this.primary.update(state.primaryIndex, actualTaken);

        if (state.loopBranch) {
            let entryIndex = this.findEntry(state.tag);
            if (entryIndex < 0) {
                // The paper inserts a backwards loop branch only when the
                // primary predictor mispredicts it; a new LTB entry starts at 0.
                if (state.primaryPrediction !== actualTaken) {
                    entryIndex = this.allocateEntry(state.tag);
                }
            } else {
                const entry = this.entries[entryIndex]!;
                if (actualTaken) {
                    entry.nonSpeculativeIterations = Math.min(
                        this.iterationMask,
                        entry.nonSpeculativeIterations + 1,
                    );
                } else {
                    // A repeated completed trip count sets the one-bit
                    // confidence flag. A changed count clears it.
                    entry.confident = entry.nonSpeculativeIterations === entry.tripCount;
                    entry.tripCount = entry.nonSpeculativeIterations;
                    entry.speculativeIterations = Math.max(
                        0,
                        entry.speculativeIterations - entry.nonSpeculativeIterations,
                    );
                    entry.nonSpeculativeIterations = 0;
                }
            }
        }

        this.resolvePending(resolution);
    }

    recover(recovery: PredictorRecovery): void {
        this.validateRecovery(recovery);
        // The paper restores every speculative iteration counter from its
        // corresponding non-speculative value after a branch misprediction.
        for (const entry of this.entries) {
            if (entry.valid) entry.speculativeIterations = entry.nonSpeculativeIterations;
        }
        this.finishRecovery(recovery);
    }

    reset(): void {
        this.primary.reset();
        this.entries.forEach((entry) => Object.assign(entry, makeEmptyEntry()));
        this.replacementCursor = 0;
        this.clearPending();
    }

    private findEntry(tag: number): number {
        return this.entries.findIndex((entry) => entry.valid && entry.tag === tag);
    }

    private allocateEntry(tag: number): number {
        const freeIndex = this.entries.findIndex((entry) => !entry.valid);
        const index = freeIndex >= 0 ? freeIndex : this.replacementCursor;
        if (freeIndex < 0) this.replacementCursor = (this.replacementCursor + 1) % this.entries.length;
        Object.assign(this.entries[index]!, {
            ...makeEmptyEntry(),
            valid: true,
            tag: tag >>> 0,
        });
        return index;
    }
}
