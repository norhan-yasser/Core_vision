/**
 * Alpha 21264 tournament branch predictor.
 *
 * Kessler, McLellan and Webb's published organization uses a 1K x 10-bit
 * PC-indexed local history table, a 1K x 3-bit local PHT, a 4K x 2-bit
 * global PHT indexed by 12-bit global path history, and a 4K x 2-bit chooser
 * indexed by that same global history. The chooser updates only when the
 * local and global components disagree. Both global and per-address local
 * histories are updated speculatively at prediction time and restored to the
 * mispredicted branch's checkpoint before the actual outcome is inserted.
 */
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { LocalHistoryTable } from '../../../shared/history/LocalHistoryTable.js';
import { GlobalHistoryPredictor } from '../base/GlobalHistoryPredictor.js';
import { validateConfigNumber } from '../../../utils/Validation.js';
import { selectSquashed } from '../../../shared/squash/selectSquashed.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { LocalHistorySnapshot } from '../../../shared/history/LocalHistoryTable.js';

interface TournamentState {
    readonly pc: number;
    readonly localPatternIndex: number;
    readonly globalIndex: number;
    readonly chooserIndex: number;
    readonly localPrediction: boolean;
    readonly globalPrediction: boolean;
    readonly localHistory: bigint;
    readonly localHistoryCheckpoint: LocalHistorySnapshot;
    readonly chosen: Chosen;
    readonly chosenBefore: Chosen | null;
}

type Chosen = 'local' | 'global';

export const TOURNAMENT_METADATA: PredictorMetadata = {
    id: 'tournament',
    displayName: 'Tournament (Alpha 21264)',
    family: 'dynamic',
    description: 'Alpha 21264 local/global tournament predictor with 1Kx10 local history, 1Kx3 local PHT, 4Kx2 global PHT and 4Kx2 chooser indexed by global path history.',
    implementationStatus: 'complete',
    researchFidelity: 'paper-configuration-faithful',
    researchEvidence: [{
        sourceKind: 'published-paper', result: 'algorithm-level-match',
        url: 'https://redirect.cs.umbc.edu/portal/help/architecture/alpha21264a.pdf',
        details: 'The default profile follows the Alpha 21264 dimensions and index paths in Figure 2 and Section 2.2: local history is PC-indexed, local counters use local history, global counters and chooser use 12-bit global path history, and the chooser trains only on disagreement. This is not a cycle-accurate frontend model.',
    }],
    paperReference: 'R. E. Kessler, E. J. McLellan and D. A. Webb, The Alpha 21264 Microprocessor Architecture, IEEE Micro, 1999.',
    paper: { title: 'The Alpha 21264 Microprocessor Architecture', authors: ['R. E. Kessler', 'E. J. McLellan', 'D. A. Webb'], venue: 'IEEE Micro', year: 1999, url: 'https://redirect.cs.umbc.edu/portal/help/architecture/alpha21264a.pdf', version: 'Alpha 21264 local/global tournament organization and published table dimensions' },
    enabled: true,
    defaultConfig: { tableSize: 4096, historyBits: 12, localHistoryEntries: 1024, localHistoryBits: 10, localPatternTableSize: 1024, localCounterBits: 3 },
    configSchema: [
        { key: 'tableSize', label: 'Global and chooser entries', description: 'Alpha 21264 default: 4096 counters in each table; power of two.', type: 'number', defaultValue: 4096, minimum: 2, maximum: 65536, integer: true },
        { key: 'historyBits', label: 'Global path-history bits', description: 'Alpha 21264 default: 12 bits.', type: 'number', defaultValue: 12, minimum: 1, maximum: 128, integer: true },
        { key: 'localHistoryEntries', label: 'Local history entries', description: 'Alpha 21264 default: 1024 PC-indexed local histories.', type: 'number', defaultValue: 1024, minimum: 2, maximum: 65536, integer: true },
        { key: 'localHistoryBits', label: 'Local history width', description: 'Alpha 21264 default: 10 bits per local-history entry.', type: 'number', defaultValue: 10, minimum: 1, maximum: 32, integer: true },
        { key: 'localPatternTableSize', label: 'Local pattern counters', description: 'Alpha 21264 default: 1024 3-bit local prediction counters.', type: 'number', defaultValue: 1024, minimum: 2, maximum: 65536, integer: true },
        { key: 'localCounterBits', label: 'Local counter width', description: 'Alpha 21264 uses 3-bit local prediction counters.', type: 'number', defaultValue: 3, minimum: 2, maximum: 8, integer: true },
    ],
    capabilities: ['direction-prediction', 'dynamic-id', 'local-history', 'global-history', 'speculative-recovery', 'reset', 'statistics'],
    requiredStaticMetadata: [],
    requiredInputs: ['branch-pc', 'branch-outcome'],
    optionalInputs: ['unconditional-branch-outcome'],
    limitations: [
        'The publication describes predictor structure and dimensions, not a public cycle-accurate RTL/reference implementation; frontend timing and physical implementation details are outside this predictor model.',
        'Both global and per-address local histories update speculatively. Local-history recovery restores the full pre-branch snapshot, then appends the actual outcome; predictor-table training occurs once at resolution.',
    ],
};

export class Tournament extends GlobalHistoryPredictor {
    private readonly localHistory: LocalHistoryTable;
    private readonly localPattern: CounterTable;
    private readonly globalPattern: CounterTable;
    private readonly chooser: CounterTable;
    private readonly localPatternTableSize: number;
    private chosen: Chosen | null = null;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(TOURNAMENT_METADATA, { ...config, counterBits: 2 });
        const localHistoryEntries = validateConfigNumber(config, 'localHistoryEntries', 1024, 2, 65536);
        const localHistoryBits = validateConfigNumber(config, 'localHistoryBits', 10, 1, 32);
        this.localPatternTableSize = validateConfigNumber(config, 'localPatternTableSize', 1024, 2, 65536);
        const localCounterBits = validateConfigNumber(config, 'localCounterBits', 3, 2, 8);
        if ((this.localPatternTableSize & (this.localPatternTableSize - 1)) !== 0) throw new RangeError('localPatternTableSize must be a power of two.');
        this.localHistory = new LocalHistoryTable(localHistoryEntries, localHistoryBits);
        this.localPattern = new CounterTable(this.localPatternTableSize, localCounterBits, (1 << (localCounterBits - 1)) - 1);
        this.globalPattern = new CounterTable(this.tableSize, 2, 1);
        this.chooser = new CounterTable(this.tableSize, 2, 1);
    }

    protected predictCore(branch: BranchInfo, globalHistory: bigint) {
        const localHistoryCheckpoint = this.localHistory.snapshot();
        const localHistory = this.localHistory.read(branch.pc);
        const localPatternIndex = Number(localHistory & BigInt(this.localPatternTableSize - 1));
        const globalIndex = Number(globalHistory & BigInt(this.tableSize - 1));
        const chooserIndex = globalIndex;
        const localPrediction = this.localPattern.predictsTaken(localPatternIndex);
        const globalPrediction = this.globalPattern.predictsTaken(globalIndex);
        const chooserValue = this.chooser.read(chooserIndex);
        const useGlobal = chooserValue >= 2;
        const taken = useGlobal ? globalPrediction : localPrediction;
        // Alpha 21264-style speculative local history: a younger branch at
        // this PC must observe the older branch's predicted direction.
        this.localHistory.push(branch.pc, taken);
        const chosenBefore = this.chosen;
        const chosen: Chosen = useGlobal ? 'global' : 'local';
        this.chosen = chosen;
        return {
            taken,
            state: { pc: branch.pc, chooserIndex, localPatternIndex, globalIndex, localPrediction, globalPrediction, localHistory, localHistoryCheckpoint, chosen, chosenBefore } satisfies TournamentState,
            debugInfo: {
                localHistory: localHistory.toString(2), localPatternIndex, localPrediction,
                globalHistory: globalHistory.toString(2), globalIndex, globalPrediction,
                chooser: chooserValue, chooserIndex, selected: useGlobal ? 'global' : 'local',
                localPatternTableSize: this.localPatternTableSize, localCounterBits: this.localPattern.counterBits,
            },
        };
    }

    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const state = context.state as TournamentState;
        const actual = resolution.actualTaken;
        this.localPattern.update(state.localPatternIndex, actual);
        this.globalPattern.update(state.globalIndex, actual);
        if (state.localPrediction !== state.globalPrediction) this.chooser.update(state.chooserIndex, state.globalPrediction === actual);
    }

    protected override recoverCore(context: PendingPredictionContext, recovery: PredictorRecovery): void {
        const state = context.state as TournamentState;
        this.localHistory.restore(state.localHistoryCheckpoint);
        this.localHistory.push(state.pc, recovery.actualTaken);
        this.chosen = state.chosen;
    }

    protected override resetCore(): void {
        this.localHistory.reset();
        this.localPattern.reset();
        this.globalPattern.reset();
        this.chooser.reset();
        this.chosen = null;
    }

    getState(): {
        readonly type: 'tournament';
        readonly ghr: number;
        readonly localHistory: number[];
        readonly localTable: number[];
        readonly globalTable: number[];
        readonly selector: number[];
        readonly chosen: Chosen | null;
    } {
        const histories = this.localHistory.snapshot();
        return {
            type: 'tournament',
            ghr: Number(this.history.value),
            localHistory: Array.from({ length: this.localHistory.entries }, (_, i) => Number(histories.get(i) ?? 0n)),
            localTable: Array.from(this.localPattern.snapshot()),
            globalTable: Array.from(this.globalPattern.snapshot()),
            selector: Array.from(this.chooser.snapshot()),
            chosen: this.chosen,
        };
    }

    squash(dynamicIds: readonly string[]): void {
        const squashed = selectSquashed(this.pendingContextsSnapshot(), dynamicIds);
        const [oldest] = squashed;
        if (oldest) {
            const state = oldest.state as TournamentState;
            this.history.restore(oldest.checkpoint as bigint);
            this.localHistory.restore(state.localHistoryCheckpoint);
            this.chosen = state.chosenBefore;
        }
        for (const context of squashed) this.forgetPendingContext(context.branch.dynamicId);
    }
}
