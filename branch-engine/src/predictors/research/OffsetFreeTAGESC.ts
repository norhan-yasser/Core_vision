import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import { createResearchTageConfigSchema } from './researchTageConfigSchema.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { FetchBlockInputEvent, PredictorInputEvent } from '../../core/types/PredictorInput.js';
import type { BlockBranchPrediction } from '../../core/interfaces/IBlockBranchPredictor.js';
import type { ResearchTageContext, ResearchTageDecision, ResearchTagePendingState } from './base/ResearchTAGEBase.js';
import { ResearchTAGEBase, branchPcHash, saturatingSigned, saturatingUnsigned } from './base/ResearchTAGEBase.js';
import { hash32 } from '../../utils/BitUtils.js';

/**
 * Offset-Free TAGE-SC — executable TypeScript research implementation.
 * Paper target: Offset-Free TAGE-SC: Conditional-Branch-Level Prediction for Wide Fetch Frontends (The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA).
 *
 * The normal BranchInfo contract (PC, opcode, target/fall-through and the
 * engine-maintained speculative branch history) is sufficient to run.
 * Extra trace events are optional and improve paper-specific behavior.
 */

export const OFFSET_FREE_TAGE_SC_METADATA: PredictorMetadata = {
  id: 'offset-free-tage-sc',
  displayName: 'Offset-Free TAGE-SC',
  family: 'tage',
  description: 'Educational 64-instruction/8-branch rank-based P1-GShare/P2-TAGE model with compact PC-bias, taken-path and global-history correction; author-specific frontend scheduling remains unverified.',
  implementationStatus: 'educational',
  enabled: true,
  defaultConfig: { tableSize: 4096, taggedTableSize: 1024, historyBits: 128, tagBits: 12, taggedTables: 8 },
  configSchema: createResearchTageConfigSchema({ baseTableSize: 4096, taggedTableSize: 1024, historyBits: 128, tagBits: 12 }),
  capabilities: ['direction-prediction', 'speculative-history-recovery', 'optional-rich-inputs', 'research-inspired'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-opcode', 'branch-target', 'branch-outcome'],
  optionalInputs: ['fetch-blocks', 'branch-rank'],
  researchFidelity: 'unverified',
  researchEvidence: [
    { sourceKind: 'official-proceedings', result: 'not-compared', url: 'https://cbp-ng.bpchamp.com/program', details: "The official CBP-NG program lists Offset-Free TAGE-SC with a code artifact link. The artifact was not downloaded or run; the current rank-aware index and correction components are only a software-level sketch, not a comparison with the authors' source." },
  ],
  paperReference: 'Offset-Free TAGE-SC: Conditional-Branch-Level Prediction for Wide Fetch Frontends, The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA.',
  paper: {
    title: 'Offset-Free TAGE-SC: Conditional-Branch-Level Prediction for Wide Fetch Frontends',
    authors: ['Yashwant Kumar Balivada', 'Sairam Viswanathan Susarla'],
    venue: 'The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA',
    year: 2026,
    url: 'https://cbp-ng.bpchamp.com/program',
    artifactUrl: 'https://archive.org/download/cbp-ng_proceedings/Balivada_Susarla-code.zip',
    version: 'CBP-NG 2026 submission',
  },
  limitations: ['Captures the rank-conditioned first/second-level idea, but not the paper\'s complete offset-free history construction, frontend timing, bank scheduling, statistical-corrector organization or exact configuration.',
    'This is an executable TypeScript research-inspired implementation, not a claim of bit-for-bit equivalence with the authors\' RTL/simulator artifact.',
    'The complete published configuration is approximated where its timing, storage or trace-specific assumptions are not represented by the scalar BranchInfo API.'],
};

export class OffsetFreeTAGESC extends ResearchTAGEBase {
  private readonly gshareCounters = new Uint8Array(4096);
  private readonly pcBias = new Int8Array(2048);
  private readonly pathCorrector = new Int8Array(2048);
  private readonly takenPathCorrector = new Int8Array(2048);
  private takenPathHistory = 0n;

  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(OFFSET_FREE_TAGE_SC_METADATA, config, { historyLengths: [4, 8, 16, 32, 64, 96, 128, 128] });
    this.gshareCounters.fill(1);
  }

  override consumeInput(event: PredictorInputEvent): void {
    if (event.kind === 'fetch-block') this.validateBlockEnvelope(event);
    super.consumeInput(event);
  }

  override predictBlock(block: FetchBlockInputEvent): readonly BlockBranchPrediction[] {
    this.validateBlockEnvelope(block);
    return super.predictBlock(block);
  }

  private validateBlockEnvelope(block: FetchBlockInputEvent): void {
    if (block.instructions.length > 64) {
      throw new RangeError('Offset-Free TAGE-SC predict blocks may contain at most 64 instructions. Split the fetch window before prediction.');
    }
    if (block.conditionalBranches.length > 8) {
      throw new RangeError('Offset-Free TAGE-SC supports at most 8 conditional branches per predict block. Split the fetch window before prediction.');
    }
  }

  protected override getBaseTableIndex(pc: number, rank: number): number {
    return hash32(branchPcHash(pc) ^ rank) & this.baseMask;
  }

  protected override getTaggedBankKey(pc: number, foldedHistory: number, rank: number): number {
    return hash32(rank ^ foldedHistory ^ branchPcHash(pc));
  }

  protected predictAlgorithm(context: ResearchTageContext): ResearchTageDecision {
    const pc = branchPcHash(context.branch.pc);
    const slot = Math.max(0, Math.min(7, context.rank - 1));
    const gshareIndex = hash32(pc ^ Number(context.history & 0xffff_ffffn) ^ slot) & 4095;
    const gshare = (this.gshareCounters[gshareIndex] ?? 1) >= 2;
    const bias = this.pcBias[pc & 2047] ?? 0;
    const pathIndex = hash32(pc ^ Number(context.history & 0xffn)) & 2047;
    const path = this.pathCorrector[pathIndex] ?? 0;
    const takenPathIndex = hash32(
      pc ^ slot ^ Number(this.takenPathHistory & 0xffff_ffffn) ^ Number((this.takenPathHistory >> 32n) & 0xffff_ffffn),
      0x7f4a7c15,
    ) & 2047;
    const takenPath = this.takenPathCorrector[takenPathIndex] ?? 0;
    const scScore = bias + path + takenPath;
    const taken = Math.abs(scScore) >= 2 ? scScore >= 0 : (context.tage.provider >= 0 ? context.tage.providerPrediction : gshare);
    return {
      taken,
      selected: 'rank-indexed-gshare-plus-tage-sc',
      confidence: Math.min(1, Math.abs(scScore || context.tage.score) / 8),
      algorithmState: { pc, gshareIndex, pathIndex, takenPathIndex, slot },
      debugInfo: {
        predictionLevel1: 'rank-indexed-gshare',
        predictionLevel2: context.tage.provider >= 0 ? 'rank-indexed-tage' : 'bimodal-fallback',
        correctorComponents: { pcBias: bias, globalHistoryPath: path, takenPath },
        takenPathIndex,
        conditionalBranchRank: context.rank,
      },
    };
  }

  protected updateAlgorithm(state: ResearchTagePendingState, resolution: BranchResolution): void {
    const token = state.algorithmState as { pc: number; gshareIndex: number; pathIndex: number; takenPathIndex: number; slot: number };
    this.gshareCounters[token.gshareIndex] = saturatingUnsigned((this.gshareCounters[token.gshareIndex] ?? 1) + (resolution.actualTaken ? 1 : -1));
    this.pcBias[token.pc & 2047] = saturatingSigned((this.pcBias[token.pc & 2047] ?? 0) + (resolution.actualTaken ? 1 : -1));
    this.pathCorrector[token.pathIndex] = saturatingSigned((this.pathCorrector[token.pathIndex] ?? 0) + (resolution.actualTaken ? 1 : -1));
    this.takenPathCorrector[token.takenPathIndex] = saturatingSigned((this.takenPathCorrector[token.takenPathIndex] ?? 0) + (resolution.actualTaken ? 1 : -1));
    if (resolution.actualTaken) {
      const branchBits = BigInt(branchPcHash(resolution.branch.pc) & 0x3f);
      this.takenPathHistory = ((this.takenPathHistory << 6n) ^ branchBits) & ((1n << 48n) - 1n);
    }
  }

  protected override resetAlgorithm(): void {
    this.gshareCounters.fill(1);
    this.pcBias.fill(0);
    this.pathCorrector.fill(0);
    this.takenPathCorrector.fill(0);
    this.takenPathHistory = 0n;
  }
}
