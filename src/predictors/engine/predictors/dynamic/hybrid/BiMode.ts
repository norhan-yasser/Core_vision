/**
 * Bi-Mode Predictor - Dynamic Hybrid Predictor
 *
 * Uses two global-history-indexed prediction banks with deliberately different
 * initial biases: one favors Taken and the other favors Not Taken. A separate
 * PC-indexed chooser selects which bank supplies the prediction for the current
 * branch, allowing the design to keep direction tendencies more separated.
 *
 * Organization:
 * - Chooser: a two-bit counter selected by the branch PC.
 * - Taken bank: global-history-indexed counters initialized toward Taken.
 * - Not-Taken bank: global-history-indexed counters initialized toward Not Taken.
 *
 * Prediction: The chooser selects one bank, and that bank's counter determines
 * the direction. Update: The selected bank is trained with the actual outcome,
 * and the chooser is updated using the resolved direction. This is the compact
 * two-bank implementation represented by this project.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { GlobalHistoryPredictor } from '../base/GlobalHistoryPredictor.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';

/**
 * Metadata and default configuration for Bi-Mode.
 */
export const BI_MODE_METADATA: PredictorMetadata = {
    id: "bi-mode",
    displayName: "Bi-Mode",
    family: "dynamic",
    description: "Complete software Bi-Mode predictor with a PC-indexed choice table and two global-history direction banks.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [
        { sourceKind: 'published-paper', result: 'algorithm-level-match', url: 'https://tnm.engin.umich.edu/wp-content/uploads/sites/353/2024/04/1997.12.The_Bi-Mode_Branch_Predictor.pdf', details: "The implementation has a PC-indexed choice PHT, two differently biased direction PHTs indexed by PC XOR global history, trains only the selected direction bank, and applies the paper's partial chooser-update condition. Its table dimensions and reset defaults are configurable software choices, not a published hardware configuration." },
        { sourceKind: 'independent-implementation', result: 'not-compared', url: 'https://github.com/gem5/gem5/blob/stable/src/cpu/pred/bi_mode.cc', details: "gem5 also provides a BiModeBP implementation and configuration, but no event-by-event differential run has been performed for this package." },
    ],
    paperReference: 'Chih-Chieh Lee, I-Cheng K. Chen and Trevor N. Mudge, The Bi-Mode Branch Predictor, MICRO 1997, pp. 4–13, DOI: 10.1109/MICRO.1997.645792.',
    paper: { title: 'The Bi-Mode Branch Predictor', authors: ['Chih-Chieh Lee', 'I-Cheng K. Chen', 'Trevor N. Mudge'], venue: '30th Annual IEEE/ACM International Symposium on Microarchitecture (MICRO)', year: 1997, doi: '10.1109/MICRO.1997.645792', url: 'https://tnm.engin.umich.edu/wp-content/uploads/sites/353/2024/04/1997.12.The_Bi-Mode_Branch_Predictor.pdf', version: 'PC-indexed choice PHT and two PC-XOR-global-history direction banks' },
    enabled: true,
    defaultConfig: {
        tableSize: 256,
        historyBits: 8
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
        }
    ],
    capabilities: [
        "direction-prediction",
        "dynamic-id",
        "reset",
        "statistics"
    ],
    requiredStaticMetadata: [],
    limitations: ["The default table dimensions are a configurable software profile, not a particular hardware storage budget. The choice PHT starts weakly Taken, while the direction banks start weakly Taken and weakly Not-Taken as described in the paper."]
};

export class BiMode extends GlobalHistoryPredictor {
    private readonly chooser = new CounterTable(this.tableSize, 2, 2);
    private readonly takenBank = new CounterTable(this.tableSize, 2, 2);
    private readonly notTakenBank = new CounterTable(this.tableSize, 2, 1);
    constructor(config: Readonly<Record<string, unknown>> = {}) { super(BI_MODE_METADATA, { ...config, counterBits: 2 }); }
    /** Calculates the prediction from the current branch and history snapshot. */
    protected predictCore(branch: BranchInfo, history: bigint) {
        const pcIndex = Indexing.pc(branch.pc, this.tableSize);
        const historyIndex = Indexing.gshare(branch.pc, history, this.tableSize);
        const chooser = this.chooser.read(pcIndex);
        const chooseTakenBank = chooser >= 2;
        const selected = chooseTakenBank ? this.takenBank : this.notTakenBank;
        const counter = selected.read(historyIndex);
        const predictedTaken = counter >= 2;
        return {
            taken: predictedTaken,
            state: {
                pcIndex,
                historyIndex,
                chooseTakenBank,
                predictedTaken,
            },
            debugInfo: {
                chooser,
                selectedBank: chooseTakenBank ? 'taken-biased' : 'not-taken-biased',
                counter,
                selectedBankPrediction: predictedTaken,
            },
        };
    }

    /** Updates the predictor state using the actual branch outcome. */
    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const actual = resolution.actualTaken;
        const state = context.state as {
            pcIndex: number;
            historyIndex: number;
            chooseTakenBank: boolean;
            predictedTaken: boolean;
        };
        // Bi-Mode updates only the selected direction bank. The choice table
        // is trained toward the actual direction except when its bias choice
        // disagrees with the outcome but the selected direction counter was
        // nevertheless correct (the published partial-update rule).
        (state.chooseTakenBank ? this.takenBank : this.notTakenBank).update(state.historyIndex, actual);
        if (state.predictedTaken !== actual || state.predictedTaken === state.chooseTakenBank) {
            this.chooser.update(state.pcIndex, actual);
        }
    }

    /** Restores predictor-specific tables and state to their initial values. */
    protected override resetCore(): void {
        this.chooser.reset();
        this.takenBank.reset();
        this.notTakenBank.reset();
    }
}
