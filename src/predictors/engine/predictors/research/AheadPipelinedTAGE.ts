import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import { createResearchTageConfigSchema } from './researchTageConfigSchema.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { ResearchTageContext, ResearchTageDecision, ResearchTagePendingState } from './base/ResearchTAGEBase.js';
import { ResearchTAGEBase } from './base/ResearchTAGEBase.js';

/**
 * Energy-Efficient Ahead-Pipelined TAGE — executable TypeScript research implementation.
 * Paper target: An Energy-Efficient Ahead-Pipelined TAGE Branch Predictor for CBP-NG (The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA).
 *
 * The normal BranchInfo contract (PC, opcode, target/fall-through and the
 * engine-maintained speculative branch history) is sufficient to run.
 * Extra trace events are optional and improve paper-specific behavior.
 */

export const AHEAD_PIPELINED_TAGE_METADATA: PredictorMetadata = {
  id: 'ahead-pipelined-tage',
  displayName: 'Energy-Efficient Ahead-Pipelined TAGE',
  family: 'tage',
  description: 'Educational ten-bank synchronous TAGE software proxy. Pipeline-stage hints are diagnostic only; the paper’s ahead-folding and adaptive early-access pipeline are not implemented.',
  implementationStatus: 'educational',
  enabled: true,
  defaultConfig: { tableSize: 4096, taggedTableSize: 1024, historyBits: 128, tagBits: 12, taggedTables: 10 },
  configSchema: createResearchTageConfigSchema({ baseTableSize: 4096, taggedTableSize: 1024, historyBits: 128, tagBits: 12 }),
  capabilities: ['direction-prediction', 'speculative-history-recovery', 'optional-rich-inputs', 'research-inspired'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-opcode', 'branch-target', 'branch-outcome'],
  optionalInputs: ['cycle-timing'],
  researchFidelity: 'unverified',
  researchEvidence: [
    { sourceKind: 'official-proceedings', result: 'not-compared', url: 'https://cbp-ng.bpchamp.com/program', details: "The official CBP-NG program lists Ahead-Pipelined TAGE and a code artifact. The artifact was not fetched or run. The current implementation limits lookup by a supplied stage but does not prove the authors' ahead-of-time folded-history computation, parallel table access or timing schedule." },
  ],
  paperReference: 'An Energy-Efficient Ahead-Pipelined TAGE Branch Predictor for CBP-NG, The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA.',
  paper: {
    title: 'An Energy-Efficient Ahead-Pipelined TAGE Branch Predictor for CBP-NG',
    authors: ['Nhat Dang', 'Eric Rotenberg'],
    venue: 'The Next-Generation Championship in Branch Prediction (CBP-NG), in conjunction with ISCA',
    year: 2026,
    url: 'https://cbp-ng.bpchamp.com/program',
    artifactUrl: 'https://archive.org/download/cbp-ng_proceedings/Dang_Rotenberg-code.zip',
    version: 'CBP-NG 2026 submission',
  },
  limitations: ['The previous stage-limited lookup was removed because a fetch/decode/rename label is not the paper\'s bank-gating algorithm. This predictor now consults the same full software TAGE bank set regardless of stage; it still does not implement speculative ahead-folded-history precomputation, parallel early table access, adaptive long-bank gating, timing/energy modelling or the exact CBP-NG scheduler.',
    'This is an executable TypeScript research-inspired implementation, not a claim of bit-for-bit equivalence with the authors\' RTL/simulator artifact.',
    'The complete published configuration is approximated where its timing, storage or trace-specific assumptions are not represented by the scalar BranchInfo API.'],
};

export class AheadPipelinedTAGE extends ResearchTAGEBase {
  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(AHEAD_PIPELINED_TAGE_METADATA, config, { historyLengths: [4, 8, 16, 32, 64, 96, 128, 128, 128, 128] });
  }

  protected predictAlgorithm(context: ResearchTageContext): ResearchTageDecision {
    const cycleHint = this.getCycleHint(context.branch.dynamicId);
    let confidence = Math.min(1, Math.abs(context.tage.score) / 4);
    if (cycleHint !== undefined && this.getLatestCycle() >= cycleHint) confidence *= 0.98;
    return {
      taken: context.tage.providerPrediction,
      selected: cycleHint === undefined ? 'synchronous-tage-software-proxy' : 'synchronous-tage-with-cycle-diagnostic',
      confidence,
      algorithmState: { cycleHint, stage: context.pipelineStage, banksUsed: context.banksUsed },
      debugInfo: {
        lookupMode: 'full-bank-software-lookup',
        stageHintAffectsLookup: false,
        aheadFoldedHistoryImplemented: false,
      },
    };
  }

  protected updateAlgorithm(_state: ResearchTagePendingState, _resolution: BranchResolution): void {
    // Resolved outcome training is fully handled by the shared TAGE tables.
  }

  protected override getFallbackReason(context: Omit<ResearchTageContext, 'tage' | 'banksUsed'>): string {
    return context.pipelineStage === undefined
      ? 'No pipeline-stage/cycle hint supplied: all software TAGE banks are consulted.'
      : `Pipeline stage ${context.pipelineStage} is retained as diagnostic metadata only; it does not gate TAGE bank lookups.`;
  }
}
