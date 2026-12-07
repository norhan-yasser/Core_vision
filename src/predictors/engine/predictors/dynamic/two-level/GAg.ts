/**
 * GAg — Global Adaptive, Global Pattern History Table.
 *
 * This is the GAg organization from Yeh and Patt's two-level taxonomy: one
 * 18-bit global branch-history register indexes one shared 2^18-entry PHT.
 * Every PHT entry is a two-bit up/down counter initialized to state 3.
 * Eighteen bits is the longest GAg history length evaluated in the paper.
 *
 * Prediction reads PHT[GHR] and predicts Taken for states 2 or 3. The predicted
 * direction is shifted into the global history immediately, allowing younger
 * branches to see it before resolution. A misprediction restores the saved
 * history checkpoint and inserts the actual direction. Counter training uses
 * the actual result. Unconditional control transfers must be supplied as
 * Taken events because the global branch history includes them.
 *
 * The paper does not prescribe the initial GHR contents; this simulator uses
 * zero. The 18-bit configuration has 2^18 two-bit counters (64 KiB of PHT
 * storage) and is a direction-prediction model, not the paper's full fetch
 * target-buffer/pipeline timing simulation.
 */
import { GlobalTwoLevel } from './base/GlobalTwoLevelBase.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';

/** Research configuration and metadata for the published GAg 18-bit point. */
export const GAG_METADATA: PredictorMetadata = {
  id: 'gag',
  displayName: 'GAg',
  family: 'dynamic',
  description: 'One global 18-bit history register indexes one shared 2^18-entry A2 pattern table.',
  implementationStatus: 'complete',
  researchFidelity: 'paper-configuration-faithful',
  researchEvidence: [{
    sourceKind: 'published-paper', result: 'matches',
    url: 'https://www.eecs.harvard.edu/cs146-246/p257-yeh.pdf',
    details: 'Matches Yeh–Patt GAg organization at the paper’s maximum evaluated 18-bit history point: one global history register indexes a shared 2^18 two-bit A2 PHT. Initial GHR bits are a simulator convention; A2 counters follow the paper’s initialization. No cycle-accurate fetch timing or author-code differential is claimed.',
  }],
  enabled: true,
  defaultConfig: { historyBits: 18, counterBits: 2, initialState: 3 },
  configSchema: [
    { key: 'historyBits', label: 'Global history bits', description: 'Yeh–Patt GAg result point uses an 18-bit global history register.', type: 'number', defaultValue: 18, minimum: 18, maximum: 18, integer: true },
    { key: 'counterBits', label: 'PHT counter width', description: 'The published A2 automaton is a two-bit saturating counter.', type: 'number', defaultValue: 2, minimum: 2, maximum: 2, integer: true },
    { key: 'initialState', label: 'Initial A2 state', description: 'Yeh–Patt initialize A2 pattern entries to state 3 (Strongly Taken).', type: 'number', defaultValue: 3, minimum: 3, maximum: 3, integer: true },
  ],
  capabilities: ['direction-prediction', 'global-history', 'speculative-history-recovery', 'statistics'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-outcome'],
    optionalInputs: ['unconditional-branch-outcome'],
  limitations: [
    'The paper does not prescribe the initial contents of the single GHR; this simulator resets it to zero.',
    'This reproduces the published GAg 18-bit / A2 configuration, not the paper’s complete cycle-accurate fetch and target-address pipeline.',
  ],
  paperReference: 'Thomas N. Yeh and Yale N. Patt, A Comparison of Dynamic Branch Predictors that Use Two Levels of Branch History, 1993.',
  paper: {
    title: 'A Comparison of Dynamic Branch Predictors that Use Two Levels of Branch History',
    authors: ['Thomas N. Yeh', 'Yale N. Patt'],
    venue: '20th Annual International Symposium on Computer Architecture (ISCA), ACM SIGARCH Computer Architecture News 21(2), pages 257–266',
    year: 1993,
    doi: '10.1145/173682.165161',
    url: 'https://www.eecs.harvard.edu/cs146-246/p257-yeh.pdf',
    version: 'GAg(18): one 18-bit global history register and one 2^18-entry, two-bit PHT; 18 bits is the maximum history length evaluated',
  },
};

/** GAg predictor using the paper's 18-bit global-history configuration. */
export class GAg extends GlobalTwoLevel {
  constructor(config: Readonly<Record<string, unknown>> = {}) { super(GAG_METADATA, config); }
}
