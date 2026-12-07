/**
 * PAp — Per-address Branch History, Per-address Pattern History Tables.
 *
 * The reproducible profile here uses the Yeh–Patt 1993 BHT default (1024
 * entries, four-way set associative, LRU) and a selected 6-bit per-address
 * history length. Every resident BHT way owns a private 64-entry PHT of A2
 * two-bit counters. The paper defines PAp's cost as b*k + b*2^k*2 bits, but
 * its highlighted 8K-bit and 128K-bit comparison winners are PAs profiles,
 * not PAp. Therefore this is a documented PAp configuration, not a claim
 * that the paper identified it as the most accurate or cost-effective point.
 *
 * On a BHT miss, the local history starts at all ones and the miss prediction
 * uses backward-taken/forward-not-taken. The selected direction is shifted
 * speculatively; recovery restores the BHT snapshot and shifts the actual
 * outcome. Private PHT state is tied to the resident BHT way and is reset
 * when that way is reassigned.
 */
import { PerAddressTwoLevel } from './base/PerAddressTwoLevelBase.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';

/** Research configuration and metadata for the published PAp 6-bit point. */
export const PAP_METADATA: PredictorMetadata = {
  id: 'pap',
  displayName: 'PAp',
  family: 'dynamic',
  description: '1024-entry four-way LRU tagged BHT with 6-bit local histories and one private 64-entry A2 PHT per resident BHT entry.',
  implementationStatus: 'complete',
  researchFidelity: 'paper-algorithm-faithful',
  researchEvidence: [{
    sourceKind: 'published-paper', result: 'algorithm-level-match',
    url: 'https://www.eecs.harvard.edu/cs146-246/p257-yeh.pdf',
    details: 'Matches the Yeh–Patt per-address organization: 1024-entry four-way LRU tagged branch-history table, local histories retained across tag replacement, all-ones cold histories, and a BTFNT BHT-miss rule. The selected history width is one point in the paper’s sweep, not a uniquely best configuration. This direction model does not reproduce target-buffer timing or an author-code event trace.',
  }],
  enabled: true,
  defaultConfig: { historyBits: 6, bhtEntries: 1024, bhtAssociativity: 4, counterBits: 2, initialState: 3 },
  configSchema: [
    { key: 'historyBits', label: 'Local history bits', description: 'Selected reproducible 6-bit PAp profile; each resident BHT way owns 2^6 private A2 counters.', type: 'number', defaultValue: 6, minimum: 6, maximum: 6, integer: true },
    { key: 'bhtEntries', label: 'BHT entries', description: 'The paper default is a 1024-entry, four-way set-associative BHT.', type: 'number', defaultValue: 1024, minimum: 1024, maximum: 1024, integer: true },
    { key: 'bhtAssociativity', label: 'BHT associativity', description: 'The paper uses four-way set associativity and LRU replacement.', type: 'number', defaultValue: 4, minimum: 4, maximum: 4, integer: true },
    { key: 'counterBits', label: 'Private PHT counter width', description: 'The paper’s A2 automaton uses two-bit saturating counters.', type: 'number', defaultValue: 2, minimum: 2, maximum: 2, integer: true },
    { key: 'initialState', label: 'Initial A2 state', description: 'Every private A2 PHT entry starts at state 3 (Strongly Taken).', type: 'number', defaultValue: 3, minimum: 3, maximum: 3, integer: true },
  ],
  capabilities: ['direction-prediction', 'tagged-local-history', 'four-way-lru-bht', 'private-pattern-tables', 'recovery', 'statistics'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-outcome'],
    optionalInputs: ['unconditional-branch-outcome'],
  limitations: [
    "The 6-bit history length is a selected reproducible PAp profile; the paper defines the organization and cost function but does not identify this exact PAp point as the comparison winner.",
    'The model reproduces direction selection and finite BHT/PHT organization, but not target-address storage or the original fetch-pipeline timing. Private PHT state is resident-way scoped and is reinitialized when a BHT way is reassigned.',
  ],
  paperReference: 'Thomas N. Yeh and Yale N. Patt, A Comparison of Dynamic Branch Predictors that Use Two Levels of Branch History, ISCA 1993; history-table initialization/reallocation rule from their 1991 Two-Level Adaptive Training paper.',
  paper: {
    title: 'A Comparison of Dynamic Branch Predictors that Use Two Levels of Branch History',
    authors: ['Thomas N. Yeh', 'Yale N. Patt'],
    venue: '20th Annual International Symposium on Computer Architecture (ISCA), ACM SIGARCH Computer Architecture News 21(2), pages 257–266',
    year: 1993,
    doi: '10.1145/173682.165161',
    url: 'https://www.eecs.harvard.edu/cs146-246/p257-yeh.pdf',
    version: 'PAp profile: 1024-entry, four-way LRU BHT; 6-bit local history per BHT entry; 1024 resident-way-scoped private 2^6-entry A2 PHTs. The paper defines the PAp organization and cost formula but does not designate this profile as its best comparison point.',
  },
};

/** PAp predictor with a private A2 pattern table per resident tagged BHT entry. */
export class PAp extends PerAddressTwoLevel {
  constructor(config: Readonly<Record<string, unknown>> = {}) { super(PAP_METADATA, config); }
}
