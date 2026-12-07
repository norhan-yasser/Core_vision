/**
 * Agree predictor.
 *
 * Implements the published Agree mechanism described by Sprangle et al. and
 * summarized in Eden & Mudge's YAGS paper: each resident BTB branch has a
 * direction-bias bit, initialized from its first resolved direction when its
 * entry is allocated. The bit remains fixed until that BTB slot is replaced.
 * A shared PHT learns agreement/disagreement with that captured bias, indexed
 * by PC XOR global history.
 *
 * The engine does not model a full BTB, so a bounded direct-mapped, tagged
 * bias directory emulates BTB residency/replacement. On a BTB miss, the original
 * paper uses the sign of the branch offset as a temporary bias bit while still
 * consulting the agree/disagree PHT. At the first resolution, the actual branch
 * direction is latched as the persistent bias for the newly filled entry.
 */
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { CounterTable } from '../../../shared/counters/CounterTable.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { GlobalHistoryPredictor } from '../base/GlobalHistoryPredictor.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import { pcWordAddress } from '../../../utils/BitUtils.js';
import { getMips32FallThroughAddress } from '../../../core/types/BranchInfo.js';
import { validateConfigNumber } from '../../../utils/Validation.js';

interface AgreeState {
    readonly pcIndex: number;
    readonly pcTag: number;
    readonly historyIndex: number;
    readonly biasValid: boolean;
    readonly biasTaken: boolean;
}

export const AGREE_METADATA: PredictorMetadata = {
    id: 'agree', displayName: 'Agree', family: 'dynamic',
    description: 'Agree predictor with a BTB-resident latched branch bias and a separately sized shared GShare-indexed agree/disagree PHT.',
    implementationStatus: 'complete', researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [{
        sourceKind: 'published-paper', result: 'algorithm-level-match',
        url: 'https://bpb-us-e1.wpmucdn.com/sites.gatech.edu/dist/8/175/files/2015/08/AgreePredictor.pdf',
        details: 'The original Agree paper specifies a GShare-indexed 2-bit agree/disagree PHT and a bias bit stored in the BTB. The bias is the first actual direction when the BTB entry fills; before that first prediction, the branch-offset sign is used as the temporary bias. This implementation models BTB residency with a tagged direct-mapped bias directory.',
    }],
    paperReference: 'Eric Sprangle, Robert S. Chappell, Mitch Alsup and Yale N. Patt, The Agree Predictor: A Mechanism for Reducing Negative Branch History Interference, ISCA 1997, pp. 284–291.',
    paper: { title: 'The Agree Predictor: A Mechanism for Reducing Negative Branch History Interference', authors: ['Eric Sprangle', 'Robert S. Chappell', 'Mitch Alsup', 'Yale N. Patt'], venue: '24th Annual International Symposium on Computer Architecture (ISCA)', year: 1997, doi: '10.1145/264107.264210', url: 'https://bpb-us-e1.wpmucdn.com/sites.gatech.edu/dist/8/175/files/2015/08/AgreePredictor.pdf', version: 'Original Agree scheme using a GShare-indexed agree/disagree PHT and BTB-resident bias bits' },
    enabled: true, defaultConfig: { tableSize: 256, btbEntries: 256, historyBits: 8 },
    configSchema: [
        { key: 'tableSize', label: 'Agreement PHT entries', description: 'Number of global-history-indexed agree/disagree counters; power of two.', type: 'number', defaultValue: 256, minimum: 2, maximum: 65536, integer: true },
        { key: 'btbEntries', label: 'BTB bias entries', description: 'Number of tagged branch-bias slots emulating the BTB-resident bias bits; power of two.', type: 'number', defaultValue: 256, minimum: 2, maximum: 65536, integer: true },
        { key: 'historyBits', label: 'Global history bits', description: 'Width of the speculative global history register.', type: 'number', defaultValue: 8, minimum: 1, maximum: 128, integer: true },
    ],
    capabilities: ['direction-prediction', 'dynamic-id', 'global-history', 'speculative-recovery', 'tagged-bias-directory', 'reset', 'statistics'],
    requiredStaticMetadata: [],
    limitations: [
        'The original design stores the bias bit in a BTB entry. This package emulates BTB residency using a separately sized direct-mapped PC-tagged bias directory. The directory does not model BTB target storage, processor-specific replacement timing, or fetch cycles.',
        'The emulated directory is direct-mapped. A different BTB associativity or replacement policy can change which persistent branch biases remain resident.',
    ],
};

export class Agree extends GlobalHistoryPredictor {
    private readonly biasEntries: number;
    private readonly biasTags: Uint32Array;
    private readonly biasDirections: Uint8Array;
    private readonly biasValid: Uint8Array;
    private readonly agreement: CounterTable;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(AGREE_METADATA, { ...config, counterBits: 2 });
        this.biasEntries = validateConfigNumber(config, 'btbEntries', 256, 2, 65536);
        if ((this.biasEntries & (this.biasEntries - 1)) !== 0) {
            throw new RangeError('btbEntries must be a power of two.');
        }
        this.biasTags = new Uint32Array(this.biasEntries);
        this.biasDirections = new Uint8Array(this.biasEntries);
        this.biasValid = new Uint8Array(this.biasEntries);
        this.agreement = new CounterTable(this.tableSize, 2, 2);
    }

    protected predictCore(branch: BranchInfo, history: bigint) {
        const pcIndex = Indexing.pc(branch.pc, this.biasEntries);
        const pcTag = pcWordAddress(branch.pc);
        const biasValid = this.biasValid[pcIndex] === 1 && this.biasTags[pcIndex] === pcTag;
        const storedBiasTaken = biasValid ? this.biasDirections[pcIndex] === 1 : false;
        const historyIndex = Indexing.gshare(branch.pc, history, this.tableSize);
        const agreeCounter = this.agreement.read(historyIndex);
        const predictsAgree = agreeCounter >= 2;
        const fallThroughAddress = branch.fallThroughAddress ?? getMips32FallThroughAddress(branch.pc);
        // The paper uses the sign of the branch displacement as the temporary
        // bias on a BTB miss, while still consulting the agree/disagree PHT.
        const effectiveBiasTaken = biasValid ? storedBiasTaken : branch.targetAddress < fallThroughAddress;
        const taken = predictsAgree ? effectiveBiasTaken : !effectiveBiasTaken;
        return {
            taken,
            ...(biasValid ? {} : { confidence: 0 }),
            state: { pcIndex, pcTag, historyIndex, biasValid, biasTaken: effectiveBiasTaken } satisfies AgreeState,
            debugInfo: {
                biasValid, biasTaken: effectiveBiasTaken, storedBiasTaken, biasCounter: biasValid ? Number(storedBiasTaken) : null,
                agreementCounter: agreeCounter, predictsAgree, historyIndex,
                coldBiasFallback: !biasValid ? 'branch-offset-sign' : null,
                fallThroughAddress: !biasValid ? fallThroughAddress : undefined,
                confidenceSource: 'agree-pht',
                biasDirectoryEntries: this.biasEntries, agreementPHTEntries: this.tableSize, prediction: taken,
            },
        };
    }

    protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
        const state = context.state as AgreeState;
        const currentTagMatches = this.biasValid[state.pcIndex] === 1 && this.biasTags[state.pcIndex] === state.pcTag;
        if (state.biasValid) {
            // A resolved in-flight branch trains against the bias captured at
            // prediction time, even if a younger access has since evicted its
            // BTB-like slot. The directory replacement must not erase the
            // older branch's saved prediction context.
            this.agreement.update(state.historyIndex, resolution.actualTaken === state.biasTaken);
            return;
        }
        if (currentTagMatches) {
            // Another older in-flight instance of this same branch may have
            // filled the BTB-like slot after this prediction but before its
            // resolution. Once that bias exists, this sample must be trained
            // against it rather than being treated as a second first-use hit.
            const establishedBiasTaken = this.biasDirections[state.pcIndex] === 1;
            this.agreement.update(state.historyIndex, resolution.actualTaken === establishedBiasTaken);
            return;
        }

        // No entry for this branch exists at resolution time: this is the
        // first fill, so the actual direction becomes the persistent bias and
        // the first training sample is an Agree sample by construction.
        this.agreement.update(state.historyIndex, true);
        this.biasTags[state.pcIndex] = state.pcTag;
        this.biasDirections[state.pcIndex] = resolution.actualTaken ? 1 : 0;
        this.biasValid[state.pcIndex] = 1;
    }

    protected override resetCore(): void {
        this.biasTags.fill(0);
        this.biasDirections.fill(0);
        this.biasValid.fill(0);
        this.agreement.reset();
    }
}
