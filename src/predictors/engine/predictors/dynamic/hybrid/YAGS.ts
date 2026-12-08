/**
 * YAGS (Yet Another Global Scheme) Predictor - Dynamic Hybrid Predictor
 *
 * Starts with a PC-indexed bimodal base prediction and uses tagged exception
 * entries to correct cases where the base direction is unsuitable. The
 * exception lookup is indexed with PC/global-history information and stores a
 * PC tag, so an entry is used only when its tag matches the current branch.
 *
 * Organization:
 * - Base predictor: a two-bit bimodal counter per PC index.
 * - Exception banks: separate tagged entries for Taken-base and Not-Taken-base
 *   predictions, indexed by the global-history-derived context.
 *
 * Prediction: A matching exception entry overrides the base; otherwise the
 * base direction is retained. Update: The base counter learns every resolved
 * outcome, and an exception entry is created or trained when the base is wrong
 * or an existing exception is active. The exception cache is direct-mapped
 * and stores the paper's least-significant branch-address tag bits. The
 * default is the direct-mapped YAGS6 configuration from the paper.
 *
 * Scope: The project uses compact direct-mapped exception arrays and a simple
 * replacement policy, so collisions and aliasing remain possible.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { GlobalHistoryPredictor } from '../base/GlobalHistoryPredictor.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import { pcWordAddress } from '../../../utils/BitUtils.js';
import { validateConfigNumber } from '../../../utils/Validation.js';

interface ExceptionEntry { tag: number; counter: number; valid: boolean; }

/**
 * Metadata and default configuration for YAGS.
 */
export const YAGS_METADATA: PredictorMetadata = {
    id: "yags",
    displayName: "YAGS",
    family: "dynamic",
    description: "Published YAGS6 direct-mapped profile: 1024-entry bimodal choice PHT, two 512-entry direction caches, 9-bit GHR and 6-bit tags.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [
        { sourceKind: 'published-paper', result: 'algorithm-level-match', url: 'https://american.cs.ucdavis.edu/academic/readings/papers/yags.pdf', details: "The default YAGS6 profile follows the published 1024-entry choice PHT, two direct-mapped 512-entry direction caches (each half the choice-table entry count), and 6-bit least-significant word-address tags. A 9-bit GHR supplies the 512-entry direction-cache index. The software uses a normalized configurable 2-bit cache counter representation." },
        { sourceKind: 'independent-implementation', result: 'partial-match', url: 'https://github.com/OzanEkame/EC513-YAGS-BranchPredictor', details: "A public gem5 YAGS implementation is available as an independent cross-check. This project has not been run event-by-event against that implementation." },
    ],
    paperReference: 'A. N. Eden and T. N. Mudge, The YAGS Branch Prediction Scheme, MICRO 1998, pp. 69–77, DOI: 10.1109/MICRO.1998.742770.',
    paper: { title: 'The YAGS Branch Prediction Scheme', authors: ['A. N. Eden', 'T. N. Mudge'], venue: '31st Annual ACM/IEEE International Symposium on Microarchitecture (MICRO-31)', year: 1998, doi: '10.1109/MICRO.1998.742770', url: 'https://american.cs.ucdavis.edu/academic/readings/papers/yags.pdf', version: 'YAGS6: 1024-entry choice PHT, two 512-entry direct-mapped exception caches, 6-bit tags' },
    enabled: true,
    defaultConfig: {
        tableSize: 1024,
        exceptionCacheEntries: 512,
        historyBits: 9,
        tagBits: 6,
        baseInitialState: 1
    },
    configSchema: [
        {
            key: "tableSize",
            label: "Base table size",
            description: "Number of PC-indexed entries; must be a power of two.",
            type: "number",
            defaultValue: 1024,
            minimum: 2,
            maximum: 65536,
            integer: true
        },
        {
            key: "exceptionCacheEntries",
            label: "Entries per exception cache",
            description: "Each direct-mapped direction cache is half the 1024-entry choice PHT in the published YAGS6 profile.",
            type: "number",
            defaultValue: 512,
            minimum: 1,
            maximum: 32768,
            integer: true
        },
        {
            key: "historyBits",
            label: "History bits",
            description: "Number of direction-history bits. BigInt-backed histories are supported.",
            type: "number",
            defaultValue: 9,
            minimum: 1,
            maximum: 128,
            integer: true
        },
        {
            key: "tagBits",
            label: "Exception tag bits",
            description: "Number of least-significant word-address bits retained in each direct-mapped exception-cache tag (YAGS6 uses six).",
            type: "number",
            defaultValue: 6,
            minimum: 1,
            maximum: 16,
            integer: true
        },
        {
            key: "baseInitialState",
            label: "Base counter initial state",
            description: "Initial unsigned two-bit state of every bimodal base entry.",
            type: "number",
            defaultValue: 1,
            minimum: 0,
            maximum: 3,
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
        "The default entry geometry and 6-bit tag reproduce the paper's YAGS6 profile, but storage-bit accounting abstracts valid/tag/counter fields and does not model cycle timing.",
        "Base counter initialization is a configurable software choice; the YAGS paper does not prescribe a unique cold-state value for every implementation."
    ]
};

export class YAGS extends GlobalHistoryPredictor {
    private readonly base: CounterTable;
    private readonly takenExceptions: ExceptionEntry[];
    private readonly notTakenExceptions: ExceptionEntry[];
    private readonly tagMask: number;
    private readonly baseInitialState: number;
    private readonly exceptionCacheEntries: number;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(YAGS_METADATA, { ...config, counterBits: 2 });
        const tagBits = validateConfigNumber(config, 'tagBits', 6, 1, 16);
        this.tagMask = (1 << tagBits) - 1;
        this.baseInitialState = validateConfigNumber(config, 'baseInitialState', 1, 0, 3);
        this.exceptionCacheEntries = validateConfigNumber(
            config,
            'exceptionCacheEntries',
            Number(YAGS_METADATA.defaultConfig.exceptionCacheEntries),
            1,
            32768,
        );
        if ((this.exceptionCacheEntries & (this.exceptionCacheEntries - 1)) !== 0) {
            throw new RangeError('exceptionCacheEntries must be a power of two.');
        }
        this.base = new CounterTable(this.tableSize, 2, this.baseInitialState);
        this.takenExceptions = Array.from({ length: this.exceptionCacheEntries }, () => ({ tag: 0, counter: 2, valid: false }));
        this.notTakenExceptions = Array.from({ length: this.exceptionCacheEntries }, () => ({ tag: 0, counter: 1, valid: false }));
    }

    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo, history: bigint) {
        const baseIndex = Indexing.pc(branch.pc, this.tableSize);
        const basePrediction = this.base.predictsTaken(baseIndex);
        const exceptionIndex = Indexing.gshare(branch.pc, history, this.exceptionCacheEntries);
        // The YAGS paper specifies small tags made from least-significant
        // branch-address bits. MIPS word alignment is removed by pcWordAddress.
        const tag = pcWordAddress(branch.pc) & this.tagMask;
        const bank = basePrediction ? this.notTakenExceptions : this.takenExceptions;
        const entry = bank[exceptionIndex]!;
        const useException = entry.valid && entry.tag === tag;
        const taken = useException ? entry.counter >= 2 : basePrediction;
        return {
            taken,
            state: {
                baseIndex,
                exceptionIndex,
                tag,
                basePrediction,
                useException,
                finalPrediction: taken,
                bankName: basePrediction ? 'not-taken' : 'taken',
            },
            debugInfo: {
                basePrediction,
                baseIndex,
                baseTableEntries: this.tableSize,
                exceptionCacheEntries: this.exceptionCacheEntries,
                historyBits: this.history.bits,
                tagBits: Math.log2(this.tagMask + 1),
                baseCounter: this.base.read(baseIndex),
                exceptionIndex,
                exceptionTag: tag,
                exceptionHit: useException,
                prediction: taken,
            },
        };
    }

    /** Updates the predictor state using the actual branch outcome. */
    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const actual = resolution.actualTaken;
        const state = context.state as { baseIndex: number; exceptionIndex: number; tag: number; basePrediction: boolean; useException: boolean; bankName: string; finalPrediction: boolean };
        // YAGS's choice PHT follows Bi-Mode: do not train the bias table when
        // it points opposite to the actual outcome but the exception cache
        // already supplied the correct final direction.
        if (state.finalPrediction !== actual || state.finalPrediction === state.basePrediction) {
            this.base.update(state.baseIndex, actual);
        }
        const bank = state.bankName === 'not-taken' ? this.notTakenExceptions : this.takenExceptions;
        const entry = bank[state.exceptionIndex]!;
        if (actual !== state.basePrediction || state.useException) {
            if (!entry.valid || entry.tag !== state.tag) { entry.tag = state.tag; entry.counter = actual ? 2 : 1; entry.valid = true; }
            else entry.counter = actual ? Math.min(3, entry.counter + 1) : Math.max(0, entry.counter - 1);
        }
    }

    /** Restores predictor-specific tables and state to their initial values. */
    protected override resetCore(): void {
        this.base.reset();
        for (const entry of this.takenExceptions) Object.assign(entry, { tag: 0, counter: 2, valid: false });
        for (const entry of this.notTakenExceptions) Object.assign(entry, { tag: 0, counter: 1, valid: false });
    }
}
