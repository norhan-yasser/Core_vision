/**
 * GAp — Global Adaptive, Per-address Pattern Storage.
 *
 * This module implements the concrete (8,2) correlation configuration studied
 * by Pan, So and Rahmeh: an eight-bit shift register records the last eight
 * branch outcomes (including unconditional control transfers), and a 1-KiB
 * branch prediction table stores sixteen PC-selected rows, each with 2^8
 * independent two-bit counters. The global path history selects one counter
 * inside the PC row. Four low word-address bits select the row.
 *
 * Prediction: BPT[(PC[3:0], globalHistory[7:0])] supplies the A2-style
 * two-bit counter. Update: the selected counter moves one state toward the
 * resolved direction, saturating at 0 and 3; the eight-bit global shift
 * register records every branch outcome. The paper's example initializes
 * the correlation counters to zero; this is the default startup state here.
 *
 * Important input contract: conditional predictions enter the history through
 * predict(); every unconditional branch must also be delivered as an
 * `unconditional-branch` input event. Without those events, the (8,2) history
 * is incomplete and the full published configuration must not be evaluated.
 */
import { GlobalTwoLevel } from './base/GlobalTwoLevelBase.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';

/** Research configuration and metadata for Pan et al.'s 1-KiB (8,2) design. */
export const GAP_METADATA: PredictorMetadata = {
  id: 'gap',
  displayName: 'GAp (Pan 8,2 Correlation)',
  family: 'dynamic',
  description: 'Eight-branch global path history selects one of 256 two-bit counters in a PC-indexed 1-KiB BPT.',
  implementationStatus: 'complete',
  researchFidelity: 'paper-configuration-faithful',
  researchEvidence: [{
    sourceKind: 'published-paper', result: 'matches',
    url: 'https://staff.fnwi.uva.nl/s.polstra/psa2017/p76-pan.pdf',
    details: 'Matches Pan–So–Rahmeh’s (8,2) correlation predictor at its 1-KiB BPT point: an eight-outcome global history, four PC row bits, and sixteen rows of 256 two-bit counters. Unconditional transfers are part of the history stream. The worked paper example initializes correlation counters to zero. No author-code differential run is claimed.',
  }],
  enabled: true,
  defaultConfig: { historyBits: 8, pcIndexBits: 4, counterBits: 2, initialState: 0, bptBytes: 1024 },
  configSchema: [
    { key: 'historyBits', label: 'Global path-history bits', description: 'The published evaluated point is the eight-step correlation scheme.', type: 'number', defaultValue: 8, minimum: 8, maximum: 8, integer: true },
    { key: 'pcIndexBits', label: 'PC row-index bits', description: 'A 1-KiB BPT with 2^8 two-bit counters per row has sixteen PC rows.', type: 'number', defaultValue: 4, minimum: 4, maximum: 4, integer: true },
    { key: 'counterBits', label: 'Counter width', description: 'Pan et al. evaluate the (M,2) correlation scheme.', type: 'number', defaultValue: 2, minimum: 2, maximum: 2, integer: true },
    { key: 'initialState', label: 'Initial counter state', description: 'The paper’s worked correlation example initializes each two-bit subhistory counter to zero.', type: 'number', defaultValue: 0, minimum: 0, maximum: 0, integer: true },
  ],
  capabilities: ['direction-prediction', 'global-path-history', 'pc-indexed-pattern-rows', 'unconditional-branch-history', 'statistics'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-outcome'],
    optionalInputs: ['unconditional-branch-outcome'],
  limitations: [
    'The exact published (8,2), 1-KiB evaluated point is implemented; other M/N points from the paper are not exposed as this predictor ID.',
    'The original paper evaluates direction accuracy and BPT storage; this implementation does not claim cycle-accurate target-address caching.',
    'The host must feed every unconditional branch event in program order, in addition to conditional branch predictions.',
  ],
  paperReference: 'Shien-Tai Pan, Kimming So and Joseph T. Rahmeh, Improving the Accuracy of Dynamic Branch Prediction Using Branch Correlation, ASPLOS V, 1992.',
  paper: {
    title: 'Improving the Accuracy of Dynamic Branch Prediction Using Branch Correlation',
    authors: ['Shien-Tai Pan', 'Kimming So', 'Joseph T. Rahmeh'],
    venue: '5th International Conference on Architectural Support for Programming Languages and Operating Systems (ASPLOS V)',
    year: 1992,
    doi: '10.1145/143365.143490',
    url: 'https://staff.fnwi.uva.nl/s.polstra/psa2017/p76-pan.pdf',
    version: 'Eight-step, two-bit correlation predictor with a 1-KiB BPT',
  },
};

/** GAp branch-correlation predictor for the published (8,2), 1-KiB point. */
export class GAp extends GlobalTwoLevel {
  constructor(config: Readonly<Record<string, unknown>> = {}) { super(GAP_METADATA, config); }
}
