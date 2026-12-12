import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import { createResearchTageConfigSchema } from './researchTageConfigSchema.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { BranchInfo } from '../../core/types/BranchInfo.js';
import type { FetchBlockInputEvent, PredictorInputEvent } from '../../core/types/PredictorInput.js';
import type { BlockBranchPrediction } from '../../core/interfaces/IBlockBranchPredictor.js';
import type { ResearchTageContext, ResearchTageDecision, ResearchTagePendingState } from './base/ResearchTAGEBase.js';
import { ResearchTAGEBase, branchPcHash, saturatingSigned, saturatingUnsigned } from './base/ResearchTAGEBase.js';
import { foldHistory, hash32 } from '../../utils/BitUtils.js';

type MorslPending = {
  readonly filterPcIndex: number;
  readonly filterHistoryIndex: number;
  readonly rankSlot: number;
  readonly baselineTaken: boolean;
  readonly biasIndex: number;
  readonly biasTag: number;
  readonly biasHit: boolean;
  readonly biasPrediction: boolean;
  readonly historySet: number;
  readonly historyWay: number;
  readonly historyTag: number;
  readonly historyHit: boolean;
  readonly historyPrediction: boolean;
  readonly afterBiasTaken: boolean;
  readonly finalTaken: boolean;
};

const RANKS = 4;
const TC_BIAS_ENTRIES = 128;
const TC_HISTORY_SETS = 128;
const TC_HISTORY_WAYS = 2;

/**
 * MORSL — executable research-inspired implementation of the published
 * CBP-NG 2026 organization: block/rank-sensitive TAGE, TC-Bias, TC-History,
 * and a two-array allocation-guided access filter.
 *
 * The shared host contract provides scalar branches plus optional fetch-block
 * ranks. It cannot exactly model instruction-block prediction timing or the
 * authors' 37.5-KiB banking/interleaving layout, so paper fidelity remains
 * unverified even though the core predictor mechanisms are represented.
 */
export const MORSL_METADATA: PredictorMetadata = {
  id: 'morsl',
  displayName: 'MORSL',
  family: 'tage',
  description: 'Educational MORSL rank-block model with block-start-PC/rank indexing, first-predicted-taken cutoff, eight history lengths, TC-Bias/TC-History and dual allocation-guided filters; ahead-read timing remains unimplemented.',
  implementationStatus: 'educational',
  enabled: true,
  defaultConfig: { tableSize: 16384, taggedTableSize: 2048, historyBits: 512, tagBits: 12, taggedTables: 8 },
  configSchema: createResearchTageConfigSchema({ baseTableSize: 16384, taggedTableSize: 2048, historyBits: 512, tagBits: 12 }),
  capabilities: ['direction-prediction', 'speculative-history-recovery', 'optional-rich-inputs', 'research-inspired'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-opcode', 'branch-target', 'branch-outcome'],
  optionalInputs: ['fetch-blocks', 'branch-rank', 'previous-block-identity'],
  researchFidelity: 'unverified',
  researchEvidence: [
    { sourceKind: 'official-proceedings', result: 'not-compared', url: 'https://cbp-ng.bpchamp.com/program', details: "The official CBP-NG program lists the MORSL paper and a code artifact. The authors' artifact could not be retrieved or executed here; this implementation is not author-source verified." },
    { sourceKind: 'published-paper', result: 'partial-match', url: 'https://www.rsg.ci.i.u-tokyo.ac.jp/members/shioya/pdfs/Koizumi-CBP-NG%2726.pdf', details: 'Implements the paper-described eight history lengths, two TC mechanisms, and two-stage allocation filter in a software model; exact bank interleaving, instruction-block timing, table geometry, and update schedule remain approximations.' },
  ],
  paperReference: 'MORSL: Minimal-Overhead Rank-Based Predictor with Summation-Free Correction and Lazy Access, The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA, 2026.',
  paper: {
    title: 'MORSL: Minimal-Overhead Rank-Based Predictor with Summation-Free Correction and Lazy Access',
    authors: ['Toru Koizumi', 'Masanari Mizuno', 'Soma Nishida', 'Kanata Abe', 'Tomoaki Tsumura', 'Ryota Shioya'],
    venue: 'The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA',
    year: 2026,
    url: 'https://www.rsg.ci.i.u-tokyo.ac.jp/members/shioya/pdfs/Koizumi-CBP-NG%2726.pdf',
    artifactUrl: 'https://archive.org/download/cbp-ng_proceedings/Koizumi_et_al-code.zip',
    version: 'CBP-NG 2026 published paper; 37.5-KiB HARCOM target configuration',
  },
  limitations: [
    'The block API now enforces the four-conditional-branch/32-instruction limit, indexes the bimodal base and access filters using block-start PC plus branch rank where applicable, and stops the returned prediction vector after the first predicted-taken branch. It still does not recreate all paper-specific speculative block-history and ahead-read state.',
    'Implements the paper architecture at a software-model level, but not a bit-exact 37.5-KiB HARCOM storage map, physical 2:2 bank interleaving, exact six-bit taken-branch path-history insertion/shift rules, or the ahead-of-time block lookup pipeline.',
    'The access filter uses the shared host history and scalar/rank interface; it approximates the paper Mini-TAGE state and probabilistic filter reactivation.',
    'The TC-History context hash approximates the paper BrIMLI-plus-path key because the host does not supply the same block-history microarchitectural state.',
    'The authors’ downloadable code artifact was not available in this environment, so no differential comparison or paper MPKI claim is made.',
  ],
};

export class MORSL extends ResearchTAGEBase {
  private readonly filterByBlock = new Uint8Array(2048);
  private readonly filterByHistory = new Uint8Array(2048);

  private readonly tcBiasValid = new Uint8Array(TC_BIAS_ENTRIES * RANKS);
  private readonly tcBiasTags = new Uint8Array(TC_BIAS_ENTRIES * RANKS);
  private readonly tcBiasCounters = new Int8Array(TC_BIAS_ENTRIES * RANKS);
  private readonly tcBiasConfidence = new Uint8Array(TC_BIAS_ENTRIES * RANKS);

  private readonly tcHistoryValid = new Uint8Array(TC_HISTORY_SETS * TC_HISTORY_WAYS);
  private readonly tcHistoryTags = new Uint8Array(TC_HISTORY_SETS * TC_HISTORY_WAYS);
  private readonly tcHistoryCounters = new Int8Array(TC_HISTORY_SETS * TC_HISTORY_WAYS);
  private readonly tcHistoryConfidence = new Uint8Array(TC_HISTORY_SETS * TC_HISTORY_WAYS);

  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(MORSL_METADATA, config, {
      historyLengths: [5, 7, 11, 17, 33, 65, 126, 334],
      defaultBaseTableSize: 16384,
      defaultTaggedTableSize: 2048,
    });
    this.resetAlgorithm();
  }

  override consumeInput(event: PredictorInputEvent): void {
    // A shared trace may carry a wider block than MORSL can consume. In that
    // case discard only this optional block hint; scalar branch prediction
    // remains available and the strict predictBlock API still rejects it.
    if (event.kind === 'fetch-block' && !this.isBlockWithinEnvelope(event)) return;
    super.consumeInput(event);
  }

  override predictBlock(block: FetchBlockInputEvent): readonly BlockBranchPrediction[] {
    this.validateBlockEnvelope(block);
    return super.predictBlock(block);
  }

  private isBlockWithinEnvelope(block: FetchBlockInputEvent): boolean {
    return block.instructions.length <= 32 && block.conditionalBranches.length <= 4;
  }

  private validateBlockEnvelope(block: FetchBlockInputEvent): void {
    if (block.instructions.length > 32) {
      throw new RangeError('MORSL predict blocks may contain at most 32 instructions. Split the fetch window before prediction.');
    }
    if (block.conditionalBranches.length > 4) {
      throw new RangeError('MORSL supports at most 4 conditional branches per predict block. Split the fetch window before prediction.');
    }
  }

  protected override getBaseTableIndex(_pc: number, rank: number, blockStartPc: number): number {
    // MORSL's bimodal base is keyed by block-start PC and branch rank, not by
    // the individual conditional branch PC.
    return hash32(branchPcHash(blockStartPc) ^ Math.imul(rank, 0x9e3779b9)) & this.baseMask;
  }

  protected override getTaggedBankKey(
    _pc: number,
    foldedHistory: number,
    rank: number,
    previousBlockPc: number,
    bankIndex: number,
    blockStartPc: number,
  ): number {
    const blockContext = hash32(branchPcHash(blockStartPc) ^ branchPcHash(previousBlockPc));
    const rankLane = Math.imul(rank & 3, 0x85ebca6b);
    return hash32(blockContext ^ foldedHistory ^ rankLane, 0x27d4eb2d + bankIndex * 0x165667b1);
  }

  protected override getBankLookupLimit(context: Omit<ResearchTageContext, 'tage' | 'banksUsed'>): number {
    const [blockIndex, historyIndex] = this.getFilterIndices(context.blockStartPc, context.history);
    return this.filterByBlock[blockIndex] === 1 && this.filterByHistory[historyIndex] === 1 ? 8 : 2;
  }

  protected predictAlgorithm(context: ResearchTageContext): ResearchTageDecision {
    const { branch, rank, previousBlockPc, blockStartPc, history, tage } = context;
    const rankSlot = Math.max(0, Math.min(RANKS - 1, Math.trunc(rank) - 1));
    const [filterPcIndex, filterHistoryIndex] = this.getFilterIndices(blockStartPc, history);

    const blockHash = branchPcHash(blockStartPc);
    const biasBase = blockHash & (TC_BIAS_ENTRIES - 1);
    const biasIndex = biasBase * RANKS + rankSlot;
    const biasTag = hash32(blockHash ^ branchPcHash(previousBlockPc), 0x9e3779b9) & 0x7f;
    const biasHit = this.tcBiasValid[biasIndex] === 1 && this.tcBiasTags[biasIndex] === biasTag;
    const biasCounter = this.tcBiasCounters[biasIndex] ?? 0;
    const biasConfidence = this.tcBiasConfidence[biasIndex] ?? 0;
    const biasEligible = biasHit && Math.abs(biasCounter) >= 2 && biasConfidence >= 1;
    // Keep the table's raw direction separate from eligibility to override TAGE.
    // Confidence training must evaluate the table's own direction, even while
    // that direction is not yet trusted enough to affect the final prediction.
    const biasPrediction = biasHit ? biasCounter >= 0 : tage.providerPrediction;
    const afterBiasTaken = biasEligible ? biasPrediction : tage.providerPrediction;
    let taken = afterBiasTaken;
    let selected = biasEligible ? 'tc-bias' : context.banksUsed < 8 ? 'mini-tage-filtered' : 'block-tage';

    const historySet = hash32(
      blockHash ^ branchPcHash(previousBlockPc) ^ foldHistory(history, 32, 8),
      0x165667b1,
    ) & (TC_HISTORY_SETS - 1);
    const historyTag = hash32(
      blockHash ^ branchPcHash(previousBlockPc) ^ foldHistory(history, 16, 8) ^ rankSlot,
      0xd3a2646c,
    ) & 0xff;
    let historyWay = -1;
    for (let way = 0; way < TC_HISTORY_WAYS; way++) {
      const index = historySet * TC_HISTORY_WAYS + way;
      if (this.tcHistoryValid[index] === 1 && this.tcHistoryTags[index] === historyTag) {
        historyWay = way;
        break;
      }
    }
    const historyIndex = historySet * TC_HISTORY_WAYS + Math.max(0, historyWay);
    const historyHit = historyWay >= 0;
    const historyCounter = historyHit ? (this.tcHistoryCounters[historyIndex] ?? 0) : 0;
    const historyConfidence = historyHit ? (this.tcHistoryConfidence[historyIndex] ?? 0) : 0;
    const historyEligible = historyHit && historyConfidence >= 2;
    const historyPrediction = historyHit ? historyCounter >= 0 : afterBiasTaken;
    if (historyEligible) {
      taken = historyPrediction;
      selected = 'tc-history';
    }

    const pending: MorslPending = {
      filterPcIndex,
      filterHistoryIndex,
      rankSlot,
      baselineTaken: tage.providerPrediction,
      biasIndex,
      biasTag,
      biasHit,
      biasPrediction,
      historySet,
      historyWay,
      historyTag,
      historyHit,
      historyPrediction,
      afterBiasTaken,
      finalTaken: taken,
    };

    return {
      taken,
      selected,
      confidence: Math.min(1, Math.abs(taken === tage.providerPrediction ? tage.score : (historyEligible ? historyCounter : biasCounter)) / 4),
      algorithmState: pending,
      debugInfo: {
        rankSlot: rankSlot + 1,
        blockStartPc,
        banksUsed: context.banksUsed,
        tageMode: context.banksUsed < 8 ? 'mini-tage' : 'full-tage',
        lazyAccessState: [this.filterByBlock[filterPcIndex], this.filterByHistory[filterHistoryIndex]],
        tcBiasHit: biasHit,
        tcBiasDirection: biasCounter,
        tcBiasConfidence: biasConfidence,
        tcHistoryHit: historyHit,
        tcHistoryDirection: historyCounter,
        tcHistoryConfidence: historyConfidence,
        baselinePrediction: tage.providerPrediction,
        selected,
      },
    };
  }

  protected override shouldStopBlockPrediction(
    _branch: BranchInfo,
    prediction: BlockBranchPrediction['prediction'],
    _rank: number,
  ): boolean {
    // Rank-based MORSL discards predictions after the first taken branch.
    return prediction.predictedTaken;
  }

  protected updateAlgorithm(state: ResearchTagePendingState, resolution: BranchResolution): void {
    const token = state.algorithmState as MorslPending | undefined;
    if (!token) return;
    const actual = resolution.actualTaken;
    const target = actual ? 1 : -1;
    const baselineMiss = token.baselineTaken !== actual;

    if (token.biasHit) {
      const old = this.tcBiasCounters[token.biasIndex] ?? 0;
      const updated = saturatingSigned(old + target, -4, 3);
      this.tcBiasCounters[token.biasIndex] = updated;
      const confidence = this.tcBiasConfidence[token.biasIndex] ?? 0;
      if (Math.abs(updated) >= 2) {
        this.tcBiasConfidence[token.biasIndex] = saturatingUnsigned(
          confidence + (token.biasPrediction === actual ? 1 : -1),
          7,
        );
      }
    } else if (baselineMiss) {
      this.tcBiasValid[token.biasIndex] = 1;
      this.tcBiasTags[token.biasIndex] = token.biasTag;
      this.tcBiasCounters[token.biasIndex] = target;
      this.tcBiasConfidence[token.biasIndex] = 0;
    }

    const historyNeedsAllocation = token.afterBiasTaken !== actual;
    if (token.historyHit) {
      const index = token.historySet * TC_HISTORY_WAYS + token.historyWay;
      const old = this.tcHistoryCounters[index] ?? 0;
      const updated = saturatingSigned(old + target, -4, 3);
      this.tcHistoryCounters[index] = updated;
      const confidence = this.tcHistoryConfidence[index] ?? 0;
      this.tcHistoryConfidence[index] = saturatingUnsigned(confidence + (token.historyPrediction === actual ? 1 : -1), 15);
    } else if (historyNeedsAllocation) {
      const first = token.historySet * TC_HISTORY_WAYS;
      const second = first + 1;
      const way = this.tcHistoryValid[first] === 0 ? 0
        : this.tcHistoryValid[second] === 0 ? 1
          : (this.tcHistoryConfidence[first] ?? 0) <= (this.tcHistoryConfidence[second] ?? 0) ? 0 : 1;
      const index = first + way;
      this.tcHistoryValid[index] = 1;
      this.tcHistoryTags[index] = token.historyTag;
      this.tcHistoryCounters[index] = target;
      this.tcHistoryConfidence[index] = 0;
    }

    // Two 1-bit filters are reopened on misses and are sparsely cleared after
    // correct outcomes to model the paper's Mini-TAGE guided lazy bank access.
    if (baselineMiss) {
      this.filterByBlock[token.filterPcIndex] = 1;
      this.filterByHistory[token.filterHistoryIndex] = 1;
    } else if ((hash32(token.filterPcIndex ^ token.filterHistoryIndex ^ resolution.resolutionCycle) & 0x3f) === 0) {
      if ((hash32(token.filterPcIndex ^ resolution.resolutionCycle) & 1) === 0) this.filterByBlock[token.filterPcIndex] = 0;
      else this.filterByHistory[token.filterHistoryIndex] = 0;
    }
  }

  protected override getFallbackReason(context: Omit<ResearchTageContext, 'tage' | 'banksUsed'>): string {
    const [pcIndex, historyIndex] = this.getFilterIndices(context.blockStartPc, context.history);
    return this.filterByBlock[pcIndex] === 1 && this.filterByHistory[historyIndex] === 1
      ? 'Both allocation-guided filters permit all eight tagged banks.'
      : 'One or both allocation-guided filters suppress long-bank access; the short-history Mini-TAGE path remains active.';
  }

  protected override resetAlgorithm(): void {
    this.filterByBlock.fill(1);
    this.filterByHistory.fill(1);
    this.tcBiasValid.fill(0);
    this.tcBiasTags.fill(0);
    this.tcBiasCounters.fill(0);
    this.tcBiasConfidence.fill(0);
    this.tcHistoryValid.fill(0);
    this.tcHistoryTags.fill(0);
    this.tcHistoryCounters.fill(0);
    this.tcHistoryConfidence.fill(0);
  }

  private getFilterIndices(pc: number, history: bigint): [number, number] {
    const pcHash = branchPcHash(pc);
    return [
      hash32(pcHash, 0x9e3779b9) & 2047,
      hash32(pcHash ^ foldHistory(history, 5, 16), 0x85ebca6b) & 2047,
    ];
  }
}
