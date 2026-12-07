import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import { createResearchTageConfigSchema } from './researchTageConfigSchema.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { FetchBlockInputEvent, PredictorInputEvent } from '../../core/types/PredictorInput.js';
import type { BlockBranchPrediction } from '../../core/interfaces/IBlockBranchPredictor.js';
import type { ResearchTageContext, ResearchTageDecision, ResearchTagePendingState } from './base/ResearchTAGEBase.js';
import { ResearchTAGEBase, branchPcHash } from './base/ResearchTAGEBase.js';
import { hash32 } from '../../utils/BitUtils.js';

/**
 * RABT — Run-Ahead Block TAGE — executable TypeScript research implementation.
 * Paper target: RABT — Run-Ahead Block TAGE (The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA).
 *
 * The normal BranchInfo contract (PC, opcode, target/fall-through and the
 * engine-maintained speculative branch history) is sufficient to run.
 * Extra trace events are optional and improve paper-specific behavior.
 */

export const RABT_METADATA: PredictorMetadata = {
  id: 'rabt',
  displayName: 'RABT — Run-Ahead Block TAGE',
  family: 'tage',
  description: 'Research-informed RABT software model using the author source’s 15 geometric history lengths (2–200 bits), an 8K fallback and the 7-branch/256-instruction block envelope; author-specific groups, per-bank geometry and HARCOM pipeline remain unported.',
  implementationStatus: 'educational',
  enabled: true,
  defaultConfig: { tableSize: 8192, baseTableSize: 8192, taggedTableSize: 1024, historyBits: 200, tagBits: 12, taggedTables: 15 },
  configSchema: createResearchTageConfigSchema({ baseTableSize: 8192, taggedTableSize: 1024, historyBits: 200, tagBits: 12 }),
  capabilities: ['direction-prediction', 'speculative-history-recovery', 'optional-rich-inputs', 'research-inspired'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-opcode', 'branch-target', 'branch-outcome'],
  optionalInputs: ['fetch-blocks', 'branch-rank', 'previous-block-identity'],
  researchFidelity: 'unverified',
  researchEvidence: [
    { sourceKind: 'author-implementation', result: 'partial-match', url: 'https://github.com/ScreamingPigeon/cbp7/blob/main/predictors/RABT.hpp', revision: 'GitHub main snapshot inspected 2026-12-05; RABT.hpp SHA f9026e28c71edde682f69978fc10a2907332f8c2; RABT_common.hpp SHA 1fd42a1c55f92f6b466cf37b29f7da6e24d90fbe', details: "The author's public HARCOM implementation was retrieved and reviewed. It confirms 15 tables, geometric histories generated from 2 through 200 bits, 7 independent resolution groups, 256-instruction blocks, a 7-wide prediction vector, 8K fallback, five 1024-entry and ten 2048-entry tagged tables, per-table variable HTAG widths, 1-bit direction values with separate 2-bit hysteresis, 5-bit secondary tags and dual 4-bit meta banks. The TypeScript model still uses the shared uniform-size/signed-counter TAGE substrate and does not implement the author's per-group chains or speculative run-ahead update schedule; no HARCOM event differential has been run." },
  ],
  paperReference: 'RABT — Run-Ahead Block TAGE, The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA.',
  paper: {
    title: 'RABT — Run-Ahead Block TAGE',
    authors: ['Prakhar Gupta', 'Yuwei Sun', 'Rishav Sen', 'Reet Sinha', 'Swetha Karthikeyan'],
    venue: 'The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA',
    year: 2026,
    url: 'https://cbp-ng.bpchamp.com/program',
    artifactUrl: 'https://archive.org/download/cbp-ng_proceedings/Gupta_et_al-code.zip',
    version: 'CBP-NG 2026 submission',
  },
  limitations: ['The common TAGE substrate normalizes the author geometric history set into ascending order and uses a 200-bit history register. It does not reproduce the author’s variable physical table sizes, 7 independent resolution groups, per-table 1-bit predictions plus separate hysteresis RAMs, graded partial tags/group-id encoding, 5-bit Xor3SecTagHash5 secondary tag, dual meta banks, allocation-pressure logic or HARCOM run-ahead scheduling.',
    'This is an executable TypeScript research-inspired implementation, not a claim of bit-for-bit equivalence with the authors\' RTL/simulator artifact.',
    'The complete published configuration is approximated where its timing, storage or trace-specific assumptions are not represented by the scalar BranchInfo API.'],
};

export class RABT extends ResearchTAGEBase {
  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(RABT_METADATA, config, { historyLengths: [2, 3, 4, 5, 7, 10, 14, 20, 27, 38, 53, 74, 103, 143, 200], secondaryTag: true });
  }

  protected override getTaggedBankKey(pc: number, foldedHistory: number, rank: number): number {
    // Rank selects an independent resolution chain; block identity is checked separately.
    return branchPcHash(pc) ^ foldedHistory ^ hash32(rank, 0x27d4eb2d);
  }

  protected override getTaggedBankSecondaryTag(_pc: number, previousBlockPc: number): number {
    // Full-width identity avoids inventing an undocumented secondary-tag bit width.
    return hash32(previousBlockPc, 0x165667b1);
  }

  override consumeInput(event: PredictorInputEvent): void {
    if (event.kind === 'fetch-block') this.validateBlockEnvelope(event);
    super.consumeInput(event);
  }

  override predictBlock(block: FetchBlockInputEvent): readonly BlockBranchPrediction[] {
    this.validateBlockEnvelope(block);
    return super.predictBlock(block);
  }

  protected predictAlgorithm(context: ResearchTageContext): ResearchTageDecision {
    return {
      taken: context.tage.providerPrediction,
      selected: context.tage.provider >= 0 ? 'run-ahead-block-tage-provider' : '8k-bimodal-base-fallback',
      confidence: Math.min(1, Math.abs(context.tage.score) / 4),
      algorithmState: { rank: context.rank, previousBlockPc: context.previousBlockPc, secondaryTagChecks: context.tage.secondaryTagChecks, secondaryTagMatches: context.tage.secondaryTagMatches },
      debugInfo: {
        predictBlockBranchLimit: 7,
        predictBlockInstructionLimit: 256,
        historyProfile: '2,3,4,5,7,10,14,20,27,38,53,74,103,143,200',
        historyProfileOrdering: 'ascending-for-shared-longest-provider-selection',
        secondaryTag: 'full-width-software-previous-block-identity',
      },
    };
  }

  protected updateAlgorithm(_state: ResearchTagePendingState, _resolution: BranchResolution): void {}

  private validateBlockEnvelope(block: FetchBlockInputEvent): void {
    if (block.instructions.length > 256) {
      throw new RangeError('RABT predict blocks may contain at most 256 instructions. Split the fetch window before prediction.');
    }
    if (block.conditionalBranches.length > 7) {
      throw new RangeError('RABT supports at most 7 conditional branches per predict block. Split the fetch window before prediction.');
    }
  }

  protected override getFallbackReason(context: Omit<ResearchTageContext, 'tage' | 'banksUsed'>): string {
    return context.rank === 1 && context.previousBlockPc === 0
      ? 'No fetch-block information supplied: scalar branch prediction uses the 8K bimodal fallback until tagged histories are allocated.'
      : 'Rank selects a branch-local resolution chain; a separate previous-block identity tag must match before any tagged entry can provide a prediction.';
  }
}
