/**
 * L-TAGE — TAGE with the gem5 default loop predictor profile.
 *
 * The 12-bank LTAGE_TAGE configuration and its independent loop table follow
 * the pinned gem5 source. The final prediction is selected by WITHLOOP.
 */
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import { Gem5TAGEPredictorBase } from './base/Gem5TAGEPredictorBase.js';

export const L_TAGE_METADATA: PredictorMetadata = {
  id: 'l-tage',
  displayName: 'L-TAGE',
  family: 'tage',
  description: 'L-TAGE using the pinned gem5 twelve-bank TAGE and loop-table profiles.',
  implementationStatus: 'complete',
  researchFidelity: 'reference-equivalent',
  researchEvidence: [
    {
      sourceKind: 'published-paper',
      result: 'not-compared',
      url: 'https://www.irisa.fr/caps/people/seznec/L-TAGE.pdf',
      details: 'Primary algorithm reference; conformance is measured against the pinned executable gem5 implementation profile.',
    },
    {
      sourceKind: 'independent-implementation',
      result: 'matches',
      url: 'https://github.com/gem5/gem5/tree/9d368896ce119c17e1289dcbb18f33624724b843/src/cpu/pred',
      revision: 'gem5 stable @ 9d368896ce119c17e1289dcbb18f33624724b843',
      details: 'The L-TAGE stream matches the source-derived C++ reference at every prediction, update and recovery, including 12 TAGE banks, complete TAGE/loop state, loop allocations, iteration counts, confidence, WITHLOOP selection and random draws. Reset is checked against a fresh instance.',
    },
  ],
  enabled: true,
  defaultConfig: {
    tableSize: 16384,
    historyBits: 640,
    instShiftAmt: 2,
    randomSeed: 0x6d2b79f5,
    loopRandomSeed: 0x9e3779b9,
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
      label: 'TAGE allocation seed',
      description: 'Reproducible TAGE allocation choices for differential testing.',
      type: 'number',
      defaultValue: 0x6d2b79f5,
      minimum: 0,
      maximum: 0xffff_ffff,
      integer: true,
    },
    {
      key: 'loopRandomSeed',
      label: 'Loop allocation seed',
      description: 'Reproducible loop-table allocation choices for differential testing.',
      type: 'number',
      defaultValue: 0x9e3779b9,
      minimum: 0,
      maximum: 0xffff_ffff,
      integer: true,
    },
  ],
  capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics', 'speculative-recovery', 'path-history', 'loop-prediction'],
  requiredStaticMetadata: [],
  optionalInputs: ['unconditional-branch-outcome', 'path-history'],
  limitations: [
    'The verified profile is the pinned gem5 LTAGE_TAGE plus default LoopPredictor adapted to MIPS32 with instShiftAmt=2; it is not a claim about a particular commercial CPU or RTL implementation.',
    'Allocation decisions match for identical injected deterministic random streams; gem5 native RNG internals and native seed-to-stream mapping are not reproduced.',
  ],
  paperReference: 'Seznec, The L-TAGE Branch Predictor, Journal of Instruction-Level Parallelism 9, 2007',
};

export class LTAGE extends Gem5TAGEPredictorBase {
  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(L_TAGE_METADATA, config, true);
  }
}
