/**
 * CBP-NG 2025 Seznec statistical-corrector component.
 *
 * This is a software-state port of the active `SC`, `SCMEDIUM`, `SCGH`,
 * `SCIMLI`, `LOCALH`, `LOCALS`, `LOCALT`, `EXTRAW`, `OTHERTABLES`,
 * `FORCEONHIGHCONF` configuration in `seznec_cbp2025.h`.
 *
 * The component is paired with CBP2025TAGECore and CBP2025HistoryState for
 * the Seznec CBP-NG 2025 profile. TAGE confidence/provider signals come from
 * the separate author-derived 28-bank core. Whole-predictor event parity is
 * still pending; equation-level and targeted history/update regressions do
 * not establish full simulator equivalence.
 */
import type { CBP2025HistoryFeatures } from './CBP2025HistoryState.js';
import type { TageToken } from './TAGECore.js';

const LOG_BIAS = 11;
const BIAS_SIZE = 1 << LOG_BIAS;
const BIAS_MASK = BIAS_SIZE - 1;
const LOG_GEHL = 11;
const GEHL_SIZE = 1 << LOG_GEHL;
const GEHL_MASK = GEHL_SIZE - 1;
const LOG_SIZE_UPS = 5;
const UPDATE_SIZE = 1 << LOG_SIZE_UPS;
const PERC_WIDTH = 6;
const PERC_MASK = (1 << PERC_WIDTH) - 1;
const WIDTH_RES = 15;
const WIDTH_RESP = 11;
const IMli_ACTIVE_LIMIT = 12;

export interface CBP2025TageSignals {
  readonly longestMatchPrediction: boolean;
  readonly highConfidencePrediction: boolean;
  readonly alternatePrediction: boolean;
  readonly bimodalPrediction: boolean;
  readonly tageConfidence: number;
  readonly alternateConfidence: number;
  readonly highConfidenceValue: number;
  readonly bimodalConfidence: number;
  /** Seznec reference uses bank 0 for bimodal and 1..28 for tagged tables. */
  readonly hitBank: number;
  readonly alternateBank: number;
}

export interface CBP2025StatisticalToken {
  readonly pc: number;
  readonly history: CBP2025HistoryFeatures;
  readonly tage: CBP2025TageSignals;
  readonly finalPrediction: boolean;
  readonly correctionPrediction: boolean;
  readonly partialCorrectionPrediction: boolean;
  readonly score: number;
  readonly threshold: number;
  readonly confidence: number;
  readonly localScore: number;
  readonly imliScore: number;
  readonly globalScore: number;
  readonly biasScore: number;
  readonly localWeightIndex: number;
  readonly localWeightIndex0: number;
  readonly imliWeightIndex: number;
  readonly imliWeightIndex0: number;
  readonly updateThresholdIndex: number;
  readonly updateThresholdIndex0: number;
  readonly biasIndices: Readonly<{
    lmap: number; pc: number; pcLmap: number; alt: number; bim: number; lmHcAlt: number;
    imliTarget: number; imliBranch: number; smallImliTarget: number; smallImliBranch: number;
  }>;
  readonly gehlIndices: Readonly<Record<CBP2025GehlFamily, readonly number[]>>;
}

export type CBP2025GehlFamily =
  | 'global' | 'tageContext' | 'forward' | 'path' | 'backward'
  | 'local' | 'basicBlock' | 'localPc' | 'localGlobal';

type GehlConfig = {
  readonly lengths: readonly number[];
  readonly logEntries: number;
  readonly initializeEvenEntriesToMinusOne: boolean;
};
const GEHL_CONFIG: Readonly<Record<CBP2025GehlFamily, GehlConfig>> = {
  // The author reinit() explicitly sets every active GEHL family's even
  // indexes to -1. PGEHL is the only 1K-entry group; all others are 2K.
  global: { lengths: [53, 39, 24, 11, 4], logEntries: 11, initializeEvenEntriesToMinusOne: true },
  tageContext: { lengths: [31, 17, 7, 2], logEntries: 11, initializeEvenEntriesToMinusOne: true },
  forward: { lengths: [10], logEntries: 11, initializeEvenEntriesToMinusOne: true },
  path: { lengths: [12], logEntries: 10, initializeEvenEntriesToMinusOne: true },
  backward: { lengths: [11], logEntries: 11, initializeEvenEntriesToMinusOne: true },
  local: { lengths: [25, 16, 10, 5], logEntries: 11, initializeEvenEntriesToMinusOne: true },
  basicBlock: { lengths: [30, 18, 9, 4], logEntries: 11, initializeEvenEntriesToMinusOne: true },
  localPc: { lengths: [17, 8, 3], logEntries: 11, initializeEvenEntriesToMinusOne: true },
  localGlobal: { lengths: [45, 24, 12], logEntries: 11, initializeEvenEntriesToMinusOne: true },
};

function makeGehlBanks(config: GehlConfig): Int8Array[] {
  const entries = 1 << config.logEntries;
  return config.lengths.map(() => {
    const table = new Int8Array(entries);
    if (config.initializeEvenEntriesToMinusOne) {
      for (let i = 0; i < entries - 1; i += 2) table[i] = -1;
    }
    return table;
  });
}

function makeGehlState(): Record<CBP2025GehlFamily, Int8Array[]> {
  return Object.fromEntries(
    (Object.keys(GEHL_CONFIG) as CBP2025GehlFamily[]).map((family) => [family, makeGehlBanks(GEHL_CONFIG[family])]),
  ) as Record<CBP2025GehlFamily, Int8Array[]>;
}

function signedCounterUpdate(counter: number, taken: boolean, bits = PERC_WIDTH): number {
  const min = -(1 << (bits - 1));
  const max = (1 << (bits - 1)) - 1;
  return Math.max(min, Math.min(max, counter + (taken ? 1 : -1)));
}

function unsignedCounterUpdate(counter: number, increment: boolean, bits: number): number {
  return Math.max(0, Math.min((1 << bits) - 1, counter + (increment ? 1 : -1)));
}

function incval(counter: number): number { return 2 * counter + 1; }
function sign(value: number): boolean { return value >= 0; }
function lowBits(value: number, bits: number): number { return value & ((1 << bits) - 1); }
function shiftedPc(pc: number): number { return pc >>> 2; }
function hashPc(pc: number, shift: number): number {
  const word = shiftedPc(pc);
  return (word ^ (word >>> shift)) >>> 0;
}

/**
 * Well-defined 64-bit interpretation of the CBP-2025 `GINDEX` history mask.
 * The author header spells the mask as `(long long)((1 << length) - 1)`;
 * because `1` is a signed 32-bit int, that expression has undefined behavior
 * for the active 53/39/45-bit histories (and signed overflow at length 31).
 * The TypeScript port keeps the intended uint64 history semantics instead of
 * baking in compiler-specific output from an undefined C++ expression.
 */
export function cbp2025GehlIndex(pcWord: number, history: bigint, historyLength: number, bank: number, logEntries = LOG_GEHL): number {
  const pc = BigInt(pcWord >>> 0);
  const bounded = history & ((1n << BigInt(historyLength)) - 1n);
  const shifts = [8 - bank, 16 - 2 * bank, 24 - 3 * bank, 32 - 3 * bank, 40 - 4 * bank, 48 - 4 * bank];
  let index = pc ^ bounded;
  for (const shift of shifts) index ^= bounded >> BigInt(shift);
  return Number(index & BigInt((1 << logEntries) - 1));
}

/** CBP-2025 PC/context bias address functions, with PC already word shifted. */
export function cbp2025BiasIndices(
  pcWord: number,
  tage: CBP2025TageSignals,
  history: CBP2025HistoryFeatures,
): CBP2025StatisticalToken['biasIndices'] {
  const pc = pcWord >>> 0;
  const longest = Number(tage.longestMatchPrediction);
  const high = Number(tage.highConfidencePrediction);
  const alternate = Number(tage.alternatePrediction);
  const biasPc = (pc ^ (pc >>> (LOG_BIAS - 5))) & BIAS_MASK;
  const diffBank = tage.hitBank - tage.alternateBank;
  const altIndex = (Number(tage.longestMatchPrediction === tage.alternatePrediction)
    + (tage.tageConfidence << 1)
    + (Number(tage.alternateConfidence >= tage.tageConfidence) << 3)
    + (longest << 4)
    + ((Number(diffBank > 4) + Number(diffBank > 9) + Number(diffBank > 13)) << 5)) & 127;
  const bimIndex = (Number(tage.longestMatchPrediction === tage.bimodalPrediction)
    + (Number(tage.bimodalConfidence >= tage.tageConfidence) << 1)
    + ((Number(tage.hitBank > 0) + Number(tage.hitBank > 7) + Number(tage.hitBank > 13)) << 2)
    + (Number(tage.alternateBank > 0) << 4)
    + (longest << 5)) & 63;
  const lmHcAlt = (longest
    + (high << 1)
    + (alternate << 2)
    + (tage.tageConfidence << 3)
    + (tage.alternateConfidence << 5)
    + (tage.highConfidenceValue << 7)) & 511;
  const pcLmap = (biasPc ^ ((longest ^ (high << 1)) << (LOG_BIAS - 2))) & BIAS_MASK;
  const imliTarget = (((pc >>> 4) ^ history.fallbackTargetImli64 ^ (pc << (LOG_BIAS - 4)))) & BIAS_MASK;
  const imliBranch = (pc ^ history.fallbackBranchImli64 ^ (pc >>> (LOG_BIAS - 6))) & BIAS_MASK;
  const smallImliTarget = (((pc >>> 5) ^ history.fallbackTargetImli4 ^ (pc << (LOG_BIAS - 5)))) & BIAS_MASK;
  const smallImliBranch = ((pc ^ (pc >>> 6) ^ history.fallbackBranchImli4 ^ (pc >>> (LOG_BIAS - 6)))) & BIAS_MASK;
  return {
    lmap: longest + (high << 1), pc: biasPc, pcLmap, alt: altIndex,
    bim: bimIndex, lmHcAlt, imliTarget, imliBranch, smallImliTarget, smallImliBranch,
  };
}

function gehlIndicesFor(
  family: CBP2025GehlFamily,
  pcWord: number,
  history: bigint,
): number[] {
  const config = GEHL_CONFIG[family];
  return config.lengths.map((length, index) => cbp2025GehlIndex(pcWord, history, length, index, config.logEntries));
}

function scoreGehl(
  tables: Int8Array[],
  family: CBP2025GehlFamily,
  pcWord: number,
  history: bigint,
): { score: number; indices: number[] } {
  const indices = gehlIndicesFor(family, pcWord, history);
  const score = indices.reduce((sum, index, bank) => sum + incval(tables[bank]?.[index] ?? 0), 0);
  return { score, indices };
}

interface CBP2025ScoreParts {
  readonly score: number;
  readonly threshold: number;
  readonly biasScore: number;
  readonly globalScore: number;
  readonly localScore: number;
  readonly imliScore: number;
  readonly partialCorrectionPrediction: boolean;
  readonly indices: CBP2025StatisticalToken['biasIndices'];
  readonly gehlIndices: Record<CBP2025GehlFamily, readonly number[]>;
  readonly localWeightIndex: number;
  readonly localWeightIndex0: number;
  readonly imliWeightIndex: number;
  readonly imliWeightIndex0: number;
  readonly updateThresholdIndex: number;
  readonly updateThresholdIndex0: number;
}

export class CBP2025StatisticalCorrector {
  private readonly gehl = makeGehlState();

  private readonly biasLmap = new Int8Array(4);
  private readonly biasPc = new Int8Array(BIAS_SIZE);
  private readonly biasPcLmap = new Int8Array(BIAS_SIZE);
  private readonly biasAlt = new Int8Array(1 << 7);
  private readonly biasBim = new Int8Array(1 << 6);
  private readonly biasLmHcAlt = new Int8Array(1 << 9);
  private readonly imliBiasTarget = new Int8Array(BIAS_SIZE);
  private readonly imliBiasBranch = new Int8Array(BIAS_SIZE);
  private readonly smallImliBiasTarget = new Int8Array(BIAS_SIZE);
  private readonly smallImliBiasBranch = new Int8Array(BIAS_SIZE);

  private readonly localWeights = new Int8Array(UPDATE_SIZE);
  private readonly localWeights0 = new Int8Array(UPDATE_SIZE);
  private readonly imliWeights = new Int8Array(UPDATE_SIZE);
  private readonly imliWeights0 = new Int8Array(UPDATE_SIZE);
  private readonly updateThresholdPc = new Uint16Array(UPDATE_SIZE);
  private readonly updateThresholdPc0 = new Uint16Array(UPDATE_SIZE);
  private updateThreshold = 23;

  constructor() {
    // These are the source's explicit non-zero initializations.
    for (let index = 0; index < BIAS_SIZE - 1; index += 2) {
      this.biasPcLmap[index] = -1;
      this.imliBiasTarget[index] = -1;
      this.imliBiasBranch[index] = -1;
    }
  }

  predict(pc: number, history: CBP2025HistoryFeatures, tageToken: TageToken): CBP2025StatisticalToken {
    const tage = this.toTageSignals(tageToken);
    const parts = this.calculate(pc >>> 2, history, tage);
    const correctionPrediction = parts.score >= 0;
    const confidenceOverride = tage.tageConfidence !== 3
      || Math.abs(parts.score) >= Math.trunc(parts.threshold / 2);
    const finalPrediction = confidenceOverride ? correctionPrediction : tage.longestMatchPrediction;
    return {
      pc: pc >>> 0,
      history,
      tage,
      finalPrediction,
      correctionPrediction,
      partialCorrectionPrediction: parts.partialCorrectionPrediction,
      score: parts.score,
      threshold: parts.threshold,
      confidence: Math.min(1, Math.abs(parts.score) / Math.max(1, parts.threshold)),
      localScore: parts.localScore,
      imliScore: parts.imliScore,
      globalScore: parts.globalScore,
      biasScore: parts.biasScore,
      localWeightIndex: parts.localWeightIndex,
      localWeightIndex0: parts.localWeightIndex0,
      imliWeightIndex: parts.imliWeightIndex,
      imliWeightIndex0: parts.imliWeightIndex0,
      updateThresholdIndex: parts.updateThresholdIndex,
      updateThresholdIndex0: parts.updateThresholdIndex0,
      biasIndices: parts.indices,
      gehlIndices: parts.gehlIndices,
    };
  }

  update(token: CBP2025StatisticalToken, actualTaken: boolean, resolvedTageToken?: TageToken): void {
    // CBP-2025 recomputes `predict_using_given_hist` at resolution time. This
    // re-evaluates aliased SC counters/weights and the TAGE-derived bias inputs
    // using the original history token plus the live TAGE table state.
    const liveTage = resolvedTageToken ? this.toTageSignals(resolvedTageToken) : token.tage;
    const live = this.calculate(token.pc >>> 2, token.history, liveTage);
    const correctionPrediction = live.score >= 0;
    const shouldTrain = correctionPrediction !== actualTaken || Math.abs(live.score) < live.threshold;
    if (!shouldTrain) return;

    const lsum = live.localScore;
    const full = live.imliScore;
    if (sign(lsum) !== sign(live.score - lsum)) {
      this.localWeights[live.localWeightIndex] = signedCounterUpdate(this.localWeights[live.localWeightIndex] ?? 0, sign(lsum) === actualTaken);
      this.localWeights0[live.localWeightIndex0] = signedCounterUpdate(this.localWeights0[live.localWeightIndex0] ?? 0, sign(lsum) === actualTaken);
    }
    if (sign(full) !== sign(live.score - full)) {
      this.imliWeights[live.imliWeightIndex] = signedCounterUpdate(this.imliWeights[live.imliWeightIndex] ?? 0, sign(full) === actualTaken);
      this.imliWeights0[live.imliWeightIndex0] = signedCounterUpdate(this.imliWeights0[live.imliWeightIndex0] ?? 0, sign(full) === actualTaken);
    }

    // The source enables OPTTHRESUPD: only adapt the threshold when the SC
    // score is at least half the current threshold magnitude.
    if (Math.abs(live.score) >= Math.trunc(live.threshold / 2)) {
      const direction = correctionPrediction !== actualTaken;
      this.updateThreshold = unsignedCounterUpdate(this.updateThreshold, direction, WIDTH_RES);
      this.updateThresholdPc[live.updateThresholdIndex] = unsignedCounterUpdate(
        this.updateThresholdPc[live.updateThresholdIndex] ?? 0, direction, WIDTH_RESP,
      );
      this.updateThresholdPc0[live.updateThresholdIndex0] = unsignedCounterUpdate(
        this.updateThresholdPc0[live.updateThresholdIndex0] ?? 0, direction, WIDTH_RESP,
      );
    }

    const indices = live.indices;
    this.biasLmap[indices.lmap] = signedCounterUpdate(this.biasLmap[indices.lmap] ?? 0, actualTaken);
    this.biasPc[indices.pc] = signedCounterUpdate(this.biasPc[indices.pc] ?? 0, actualTaken);
    this.biasPcLmap[indices.pcLmap] = signedCounterUpdate(this.biasPcLmap[indices.pcLmap] ?? 0, actualTaken);
    this.biasAlt[indices.alt] = signedCounterUpdate(this.biasAlt[indices.alt] ?? 0, actualTaken);
    this.biasBim[indices.bim] = signedCounterUpdate(this.biasBim[indices.bim] ?? 0, actualTaken);
    this.biasLmHcAlt[indices.lmHcAlt] = signedCounterUpdate(this.biasLmHcAlt[indices.lmHcAlt] ?? 0, actualTaken);

    this.imliBiasTarget[indices.imliTarget] = signedCounterUpdate(this.imliBiasTarget[indices.imliTarget] ?? 0, actualTaken);
    this.imliBiasBranch[indices.imliBranch] = signedCounterUpdate(this.imliBiasBranch[indices.imliBranch] ?? 0, actualTaken);
    this.smallImliBiasTarget[indices.smallImliTarget] = signedCounterUpdate(this.smallImliBiasTarget[indices.smallImliTarget] ?? 0, actualTaken);
    this.smallImliBiasBranch[indices.smallImliBranch] = signedCounterUpdate(this.smallImliBiasBranch[indices.smallImliBranch] ?? 0, actualTaken);

    for (const family of Object.keys(GEHL_CONFIG) as CBP2025GehlFamily[]) {
      const bankTables = this.gehl[family];
      const familyIndices = live.gehlIndices[family];
      for (let bank = 0; bank < familyIndices.length; bank++) {
        const table = bankTables[bank]!;
        const index = familyIndices[bank]!;
        table[index] = signedCounterUpdate(table[index] ?? 0, actualTaken);
      }
    }
  }

  /** Full mutable CBP-NG SC state for source-differential tests (not app API). */
  getReferenceState(): Readonly<Record<string, unknown>> {
    return {
      profile: 'CBP-NG-2025-Seznec-SC',
      gehl: Object.fromEntries((Object.keys(GEHL_CONFIG) as CBP2025GehlFamily[]).map((family) => [
        family, this.gehl[family].map((table) => Array.from(table)),
      ])),
      biasLmap: Array.from(this.biasLmap),
      biasPc: Array.from(this.biasPc),
      biasPcLmap: Array.from(this.biasPcLmap),
      biasAlt: Array.from(this.biasAlt),
      biasBim: Array.from(this.biasBim),
      biasLmHcAlt: Array.from(this.biasLmHcAlt),
      imliBiasTarget: Array.from(this.imliBiasTarget),
      imliBiasBranch: Array.from(this.imliBiasBranch),
      smallImliBiasTarget: Array.from(this.smallImliBiasTarget),
      smallImliBiasBranch: Array.from(this.smallImliBiasBranch),
      localWeights: Array.from(this.localWeights),
      localWeights0: Array.from(this.localWeights0),
      imliWeights: Array.from(this.imliWeights),
      imliWeights0: Array.from(this.imliWeights0),
      updateThresholdPc: Array.from(this.updateThresholdPc),
      updateThresholdPc0: Array.from(this.updateThresholdPc0),
      updateThreshold: this.updateThreshold,
      sourceBiasBimInputs: { BIMPRED: false, BIMCONF: 0 },
    };
  }

  getDiagnostics(): Readonly<Record<string, unknown>> {
    const entries = (family: CBP2025GehlFamily) => this.gehl[family].reduce((sum, table) => sum + table.length, 0);
    const lengths = Object.fromEntries((Object.keys(GEHL_CONFIG) as CBP2025GehlFamily[]).map((family) => [family, [...GEHL_CONFIG[family].lengths]]));
    const logEntries = Object.fromEntries((Object.keys(GEHL_CONFIG) as CBP2025GehlFamily[]).map((family) => [family, GEHL_CONFIG[family].logEntries]));
    return {
      profile: 'CBP-NG-2025-Seznec-SC',
      featureFamilies: lengths,
      tableLogEntries: logEntries,
      tableEntries: Object.fromEntries((Object.keys(GEHL_CONFIG) as CBP2025GehlFamily[]).map((family) => [family, entries(family)])),
      biasEntries: {
        lmap: this.biasLmap.length, pc: this.biasPc.length, pcLmap: this.biasPcLmap.length,
        alt: this.biasAlt.length, bim: this.biasBim.length, lmHcAlt: this.biasLmHcAlt.length,
        imli: this.imliBiasTarget.length * 4,
      },
      updateWeightEntries: UPDATE_SIZE,
      updateThreshold: this.updateThreshold,
      updateThresholdEntries: UPDATE_SIZE * 2,
      activeOptions: ['SC', 'SCMEDIUM', 'SCGH', 'SCIMLI', 'LOCALH', 'LOCALS', 'LOCALT', 'EXTRAW', 'OTHERTABLES', 'FORCEONHIGHCONF'],
      sourceLoopPredictorEnabled: false,
      sourceBiasBimInputs: { BIMPRED: false, BIMCONF: 0 },
    };
  }

  reset(): void {
    for (const family of Object.keys(GEHL_CONFIG) as CBP2025GehlFamily[]) {
      this.gehl[family] = makeGehlBanks(GEHL_CONFIG[family]);
    }
    this.biasLmap.fill(0);
    this.biasPc.fill(0);
    this.biasPcLmap.fill(0);
    for (let index = 0; index < BIAS_SIZE - 1; index += 2) this.biasPcLmap[index] = -1;
    this.biasAlt.fill(0);
    this.biasBim.fill(0);
    this.biasLmHcAlt.fill(0);
    this.imliBiasTarget.fill(0);
    this.imliBiasBranch.fill(0);
    for (let index = 0; index < BIAS_SIZE - 1; index += 2) {
      this.imliBiasTarget[index] = -1;
      this.imliBiasBranch[index] = -1;
    }
    this.smallImliBiasTarget.fill(0);
    this.smallImliBiasBranch.fill(0);
    this.localWeights.fill(0);
    this.localWeights0.fill(0);
    this.imliWeights.fill(0);
    this.imliWeights0.fill(0);
    this.updateThresholdPc.fill(0);
    this.updateThresholdPc0.fill(0);
    this.updateThreshold = 23;
  }

  private calculate(pcWord: number, history: CBP2025HistoryFeatures, tage: CBP2025TageSignals): CBP2025ScoreParts {
    const indices = cbp2025BiasIndices(pcWord, tage, history);
    const pc = pcWord >>> 0;
    const biasScore = incval(this.biasLmap[indices.lmap] ?? 0)
      + (2 * incval(this.biasPc[indices.pc] ?? 0))
      + incval(this.biasPcLmap[indices.pcLmap] ?? 0)
      + incval(this.biasAlt[indices.alt] ?? 0)
      + incval(this.biasBim[indices.bim] ?? 0)
      + incval(this.biasLmHcAlt[indices.lmHcAlt] ?? 0);

    const gehlIndices = {} as Record<CBP2025GehlFamily, readonly number[]>;
    const gehlScore = (family: CBP2025GehlFamily, address: number, hist: bigint): number => {
      const result = scoreGehl(this.gehl[family], family, address >>> 0, hist);
      gehlIndices[family] = result.indices;
      return result.score;
    };

    // SCGH: the first two groups form the early partial SC prediction used by
    // allocation; the forward/path/backward families are then accumulated.
    let globalScore = gehlScore('global', pc, history.globalFeatureHistory);
    const contextPc = (pc ^ (Number(tage.longestMatchPrediction) ^ (Number(tage.highConfidencePrediction) << 1))) >>> 0;
    globalScore += gehlScore('tageContext', contextPc, history.globalFeatureHistory);
    const partialCorrectionPrediction = sign(biasScore + globalScore);
    const pathPc = (pc ^ (pc >>> 3)) >>> 0;
    globalScore += gehlScore('forward', pathPc, history.forwardPathHistory);
    globalScore += gehlScore('path', pathPc, history.pathBlockHistory);
    const imliCountsLow = history.branchImli64 < IMli_ACTIVE_LIMIT
      && history.targetImli64 < IMli_ACTIVE_LIMIT
      && history.branchImli4 < IMli_ACTIVE_LIMIT
      && history.targetImli4 < IMli_ACTIVE_LIMIT;
    if (imliCountsLow) {
      globalScore += gehlScore('backward', (pc ^ (pc >>> 6)) >>> 0, history.backwardPathHistory);
    } else {
      // Keep a stable empty list in diagnostics when the conditional family is inactive.
      gehlIndices.backward = [];
    }

    const imliScore = incval(this.imliBiasBranch[indices.imliBranch] ?? 0)
      + incval(this.imliBiasTarget[indices.imliTarget] ?? 0)
      + incval(this.smallImliBiasBranch[indices.smallImliBranch] ?? 0)
      + incval(this.smallImliBiasTarget[indices.smallImliTarget] ?? 0);

    let localScore = gehlScore('local', pc, history.localHistory);
    localScore += gehlScore('basicBlock', pc, history.basicBlockHistory);
    localScore += gehlScore('localPc', pc, history.localHistoryWithPc);
    localScore += gehlScore('localGlobal', pc, history.localHistoryWithGlobal);

    const updateThresholdIndex = (pc ^ (pc >>> 2)) & (UPDATE_SIZE - 1);
    const updateThresholdIndex0 = (pc ^ (pc >>> 5) ^ (pc >>> 3)) & (UPDATE_SIZE - 1);
    const localWeightIndex = updateThresholdIndex;
    const localWeightIndex0 = updateThresholdIndex0;
    const imliWeightIndex = updateThresholdIndex;
    const imliWeightIndex0 = updateThresholdIndex0;
    // Author source uses arithmetic right shift by 11 after multiplying the
    // two independent 6-bit extra-weight factors.
    localScore = (((64 + (this.localWeights[localWeightIndex] ?? 0))
      * (64 + (this.localWeights0[localWeightIndex0] ?? 0)) * localScore) >> 11);
    const scaledImliScore = (((64 + (this.imliWeights[imliWeightIndex] ?? 0))
      * (64 + (this.imliWeights0[imliWeightIndex0] ?? 0)) * imliScore) >> 11);

    const score = biasScore + globalScore + localScore + scaledImliScore;
    const threshold = this.updateThreshold
      + (this.updateThresholdPc[updateThresholdIndex] ?? 0)
      + (this.updateThresholdPc0[updateThresholdIndex0] ?? 0);
    return {
      score, threshold, biasScore, globalScore, localScore, imliScore: scaledImliScore,
      partialCorrectionPrediction, indices, gehlIndices,
      localWeightIndex, localWeightIndex0, imliWeightIndex, imliWeightIndex0,
      updateThresholdIndex, updateThresholdIndex0,
    };
  }

  private toTageSignals(token: TageToken): CBP2025TageSignals {
    const providerConfidence = token.tageConfidence ?? 0;
    const highConfidenceValue = token.highConfidenceValue ?? providerConfidence;
    return {
      longestMatchPrediction: token.longestMatchPrediction ?? token.providerPrediction ?? token.prediction,
      highConfidencePrediction: token.highConfidencePrediction ?? token.providerPrediction ?? token.prediction,
      alternatePrediction: token.alternate,
      // In the pinned author artifact BIMPRED and BIMCONF are declared as
      // members but never assigned; the global reference instance therefore
      // keeps their zero-initialized values for the BiasBIM feature. Do not
      // substitute the live bimodal prediction/hysteresis here.
      bimodalPrediction: false,
      tageConfidence: providerConfidence,
      alternateConfidence: token.alternateConfidence ?? 0,
      highConfidenceValue,
      bimodalConfidence: 0,
      hitBank: token.hitBank ?? (token.provider >= 0 ? token.provider + 1 : 0),
      alternateBank: token.alternateBank ?? (token.alternateProvider >= 0 ? token.alternateProvider + 1 : 0),
    };
  }
}
