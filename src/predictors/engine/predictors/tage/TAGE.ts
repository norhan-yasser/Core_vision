/**
 * TAGE — Tagged Geometric History Length predictor.
 *
 * The default is the pinned gem5 TAGEBase profile, adapted to MIPS32 word
 * addresses (instShiftAmt=2). All runtime behavior is implemented in TS.
 */
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import { Gem5TAGEPredictorBase } from './base/Gem5TAGEPredictorBase.js';

export const TAGE_METADATA: PredictorMetadata = {
  id: 'tage',
  displayName: 'TAGE',
  family: 'tage',
  description: 'TAGE predictor using the pinned gem5 default seven-bank profile.',
  implementationStatus: 'complete',
  researchFidelity: 'reference-equivalent',
  researchEvidence: [
    {
      sourceKind: 'published-paper',
      result: 'not-compared',
      url: 'https://www.jilp.org/vol8/v8paper1.pdf',
      details: 'Primary algorithm reference; conformance is measured against the pinned executable gem5 implementation profile.',
    },
    {
      sourceKind: 'independent-implementation',
      result: 'matches',
      url: 'https://github.com/gem5/gem5/tree/9d368896ce119c17e1289dcbb18f33624724b843/src/cpu/pred',
      revision: 'gem5 stable @ 9d368896ce119c17e1289dcbb18f33624724b843',
      details: '500 deterministic events match the source-derived C++ reference at prediction, update and recovery: predictions, indices/tags, folded histories, path history, bimodal arrays, every tagged entry, chooser, allocation, usefulness, RNG stream and counters. Reset is checked against a fresh instance.',
    },
  ],
  enabled: true,
  defaultConfig: {
    tableSize: 8192,
    historyBits: 130,
    instShiftAmt: 2,
    randomSeed: 0x6d2b79f5,
  },
  configSchema: [
    {
      key: 'instShiftAmt',
      label: 'Instruction shift',
      description: 'MIPS32 uses 2 because instructions are four bytes and word-aligned.',
      type: 'number',
      defaultValue: 2,
      minimum: 0,
      maximum: 2,
      integer: true,
    },
    {
      key: 'randomSeed',
      label: 'Deterministic allocation seed',
      description: 'Reproducible allocation choices for differential testing.',
      type: 'number',
      defaultValue: 0x6d2b79f5,
      minimum: 0,
      maximum: 0xffff_ffff,
      integer: true,
    },
  ],
  capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics', 'speculative-recovery', 'path-history'],
  requiredStaticMetadata: [],
  optionalInputs: ['unconditional-branch-outcome', 'path-history'],
  limitations: [
    'The verified profile is the pinned gem5 stable default adapted to MIPS32 with instShiftAmt=2; it is not a claim about a particular commercial CPU or RTL implementation.',
    'Allocation decisions match for an identical injected deterministic random stream; gem5 native RNG internals and native seed-to-stream mapping are not reproduced.',
  ],
  paperReference: 'Seznec and Michaud, A case for (partially) TAgged GEometric history length branch prediction, JILP 8, 2006',
};

export class TAGE extends Gem5TAGEPredictorBase {
  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(TAGE_METADATA, config, false);
  }
}
