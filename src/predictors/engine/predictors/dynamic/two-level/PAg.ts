/**
 * PAg — Per-address Branch History, Global Pattern History Table.
 *
 * PAg uses a per-address branch-history table and one shared pattern-history
 * table. This configured point uses the 1993 paper's default 1024-entry,
 * four-way, LRU BHT, a 12-bit local history register per resident branch, and
 * one shared 2^12-entry PHT of two-bit A2 counters initialized to state 3.
 * The paper evaluates per-address history lengths from 2 through 18 bits.
 *
 * A BHT hit indexes the shared PHT with that branch's saved local history.
 * A BHT miss uses the paper's backward-taken/forward-not-taken default. The
 * chosen direction is shifted into the local history at prediction time; on a
 * misprediction, recovery restores the saved BHT state and shifts in the
 * actual direction. Pattern counters are trained with the actual outcome.
 *
 * Unconditional branch addresses also occupy/touch BHT entries, as required
 * by the published simulation setup. Their known Taken outcome is shifted into
 * their own local history. A BHT entry's history bits are retained when its
 * tag is reassigned; a never-used entry starts with all ones.
 */
import { PerAddressTwoLevel } from './base/PerAddressTwoLevelBase.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';

/** Research configuration and metadata for the published PAg 12-bit point. */
export const PAG_METADATA: PredictorMetadata = {
  id: 'pag',
  displayName: 'PAg',
  family: 'dynamic',
  description: '1024-entry four-way LRU tagged BHT with 12-bit local histories and one shared 4096-entry A2 PHT.',
  implementationStatus: 'complete',
  researchFidelity: 'paper-algorithm-faithful',
  researchEvidence: [{
    sourceKind: 'published-paper', result: 'algorithm-level-match',
    url: 'https://www.eecs.harvard.edu/cs146-246/p257-yeh.pdf',
    details: 'Matches the Yeh–Patt per-address organization: 1024-entry four-way LRU tagged branch-history table, local histories retained across tag replacement, all-ones cold histories, and a BTFNT BHT-miss rule. The selected history width is one point in the paper’s sweep, not a uniquely best configuration. This direction model does not reproduce target-buffer timing or an author-code event trace.',
  }],
  enabled: true,
  defaultConfig: { historyBits: 12, bhtEntries: 1024, bhtAssociativity: 4, counterBits: 2, initialState: 3 },
  configSchema: [
    { key: 'historyBits', label: 'Local history bits', description: 'The 1993 paper evaluates per-address history lengths from 2 through 18 bits; this fixed comparison point uses 12.', type: 'number', defaultValue: 12, minimum: 12, maximum: 12, integer: true },
    { key: 'bhtEntries', label: 'BHT entries', description: 'The paper default is a 1024-entry, four-way set-associative BHT.', type: 'number', defaultValue: 1024, minimum: 1024, maximum: 1024, integer: true },
    { key: 'bhtAssociativity', label: 'BHT associativity', description: 'The paper uses four-way set associativity and LRU replacement.', type: 'number', defaultValue: 4, minimum: 4, maximum: 4, integer: true },
    { key: 'counterBits', label: 'PHT counter width', description: 'The paper’s A2 automaton uses two-bit saturating counters.', type: 'number', defaultValue: 2, minimum: 2, maximum: 2, integer: true },
    { key: 'initialState', label: 'Initial A2 state', description: 'The paper initializes every A2 pattern counter to state 3 (Strongly Taken).', type: 'number', defaultValue: 3, minimum: 3, maximum: 3, integer: true },
  ],
  capabilities: ['direction-prediction', 'tagged-local-history', 'four-way-lru-bht', 'shared-pattern-table', 'recovery', 'statistics'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-outcome'],
    optionalInputs: ['unconditional-branch-outcome'],
  limitations: [
    "The 12-bit local-history length is a selected point within the paper’s 2–18-bit sweep; the paper does not designate it as a unique best configuration.",
    'The 1024-entry, four-way LRU BHT and BTFNT miss rule follow the paper. BTFNT compares the target against PC+4 (the MIPS fall-through address), including the negative-displacement -1 boundary. This direction-only model does not emulate stored target-address fields or original fetch timing.',
  ],
  paperReference: 'Thomas N. Yeh and Yale N. Patt, A Comparison of Dynamic Branch Predictors that Use Two Levels of Branch History, ISCA 1993; history-table initialization/reallocation rule from their 1991 Two-Level Adaptive Training paper.',
  paper: {
    title: 'A Comparison of Dynamic Branch Predictors that Use Two Levels of Branch History',
    authors: ['Thomas N. Yeh', 'Yale N. Patt'],
    venue: '20th Annual International Symposium on Computer Architecture (ISCA), ACM SIGARCH Computer Architecture News 21(2), pages 257–266',
    year: 1993,
    doi: '10.1145/173682.165161',
    url: 'https://www.eecs.harvard.edu/cs146-246/p257-yeh.pdf',
    version: 'PAg with 1024-entry, four-way LRU BHT; 12-bit local history; shared 2^12-entry A2 PHT',
  },
};

/** PAg predictor using tagged per-address history and a shared A2 PHT. */
export class PAg extends PerAddressTwoLevel {
  constructor(config: Readonly<Record<string, unknown>> = {}) { super(PAG_METADATA, config); }
}
