/**
 * Source-derived Statistical Corrector for Jimenez Submission 53's bundled
 * 64-KiB CBP-2016 TAGE-SC-L profile.
 *
 * This is an isolated SC state machine. It consumes the author's prediction-
 * time TAGE/loop decision and history snapshot; callers remain responsible
 * for maintaining the distinct prediction-time and resolution-time contexts.
 */
import type { CBP2016TAGESCL64KBHistory } from './CBP2016TAGESCL64KB.js';

type HistorySnapshot = ReturnType<CBP2016TAGESCL64KBHistory['snapshot']>;

const LOG_BIAS = 8;
const BIAS_SIZE = 1 << LOG_BIAS;
const LOG_SIZE_UP = 6;
const SIZE_UP = 1 << LOG_SIZE_UP;
const LOG_SIZE_UPS = LOG_SIZE_UP / 2;
const SIZE_UPS = 1 << LOG_SIZE_UPS;
const PERC_WIDTH = 6;
const E_WIDTH = 6;
const CONF_WIDTH = 7;
const WIDTH_RES = 12;
const WIDTH_RESP = 8;

const SC_XLAT = Object.freeze([
  -63, -50, -43, -38, -36, -34, -33, -31, -29, -28, -26, -25, -24, -22, -21, -20,
  -19, -17, -16, -14, -14, -12, -11, -10, -9, -8, -7, -6, -4, -3, -2, 1,
  2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 14, 14, 16, 17, 19, 20, 21, 22, 24, 25,
  26, 28, 29, 31, 33, 34, 36, 38, 43, 50, 63,
]);

interface GehlConfig {
  readonly key: 'G' | 'P' | 'L' | 'S' | 'T' | 'I' | 'IM';
  readonly logEntries: number;
  readonly lengths: readonly number[];
}

const GEHL_CONFIGS: readonly GehlConfig[] = Object.freeze([
  { key: 'G', logEntries: 10, lengths: [40, 24, 10] },
  { key: 'P', logEntries: 9, lengths: [25, 16, 9] },
  { key: 'L', logEntries: 10, lengths: [11, 6, 3] },
  { key: 'S', logEntries: 9, lengths: [16, 11, 6] },
  { key: 'T', logEntries: 10, lengths: [9, 4] },
  { key: 'IM', logEntries: 9, lengths: [10, 4] },
  { key: 'I', logEntries: 8, lengths: [8] },
]);

export interface CBP2016TAGESCL64KBStatisticalCorrectorInput {
  readonly pc: number;
  /** TAGE decision after the author's optional loop override. */
  readonly predInter: boolean;
  readonly highConfidence: boolean;
  readonly mediumConfidence: boolean;
  readonly lowConfidence: boolean;
  readonly longestMatchPrediction: boolean;
  readonly alternatePrediction: boolean;
  readonly hitBank: number;
  readonly alternateBank: number;
  readonly history: HistorySnapshot;
}

export interface CBP2016TAGESCL64KBGehlLookup {
  readonly indexes: readonly number[];
  readonly rawSum: number;
  readonly translatedSum: number;
  readonly appliedWeight: boolean;
  readonly weightedScore: number;
}

export interface CBP2016TAGESCL64KBStatisticalCorrectorToken {
  readonly pc: number;
  readonly predInter: boolean;
  readonly score: number;
  readonly threshold: number;
  readonly scPrediction: boolean;
  readonly finalPrediction: boolean;
  readonly highConfidence: boolean;
  readonly mediumConfidence: boolean;
  readonly lowConfidence: boolean;
  readonly biasIndexes: readonly [number, number, number];
  readonly biasCounters: readonly [number, number, number];
  readonly biasTranslated: readonly [number, number, number];
  readonly biasRawSum: number;
  readonly biasWeightApplied: boolean;
  readonly groupIndexes: Readonly<Record<GehlConfig['key'], readonly number[]>>;
  readonly groupRawSums: Readonly<Record<GehlConfig['key'], number>>;
  readonly groupTranslatedSums: Readonly<Record<GehlConfig['key'], number>>;
  readonly groupWeightIndexes: Readonly<Record<GehlConfig['key'], number>>;
  readonly groupWeightApplied: Readonly<Record<GehlConfig['key'], boolean>>;
}

export interface CBP2016TAGESCL64KBStatisticalCorrectorUpdateResult {
  readonly trained: boolean;
  readonly chooserUpdated: boolean;
  readonly thresholdUpdated: boolean;
  readonly groupsUpdated: readonly string[];
  readonly biasUpdated: boolean;
  readonly score: number;
  readonly threshold: number;
}

export interface CBP2016TAGESCL64KBStatisticalCorrectorSnapshot {
  readonly bias: Int8Array;
  readonly biasSk: Int8Array;
  readonly biasBank: Int8Array;
  readonly gehl: Readonly<Record<GehlConfig['key'], Int8Array>>;
  readonly weights: Readonly<Record<GehlConfig['key'] | 'B', Int8Array>>;
  readonly updateThresholds: Int16Array;
  readonly updateThreshold: number;
  readonly firstH: number;
  readonly secondH: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function saturatingUpdate(current: number, taken: boolean, bits: number): number {
  const minimum = -(1 << (bits - 1));
  const maximum = (1 << (bits - 1)) - 1;
  return clamp(current + (taken ? 1 : -1), minimum, maximum);
}

function translateCounter(counter: number): number {
  const value = counter <= -32 ? -31 : counter;
  if (value < -31 || value > 31) throw new RangeError("SC counter is outside the author transfer-function domain.");
  return SC_XLAT[value + 31]!;
}

function localIndex(pc: number): number { return ((pc ^ (pc >>> 2)) & 0xff) >>> 0; }
function secondLocalIndex(pc: number): number { return ((pc ^ (pc >>> 5)) & 0x0f) >>> 0; }
function thirdLocalIndex(pc: number): number { return ((pc ^ (pc >>> 10)) & 0x0f) >>> 0; }

function biasIndexes(input: CBP2016TAGESCL64KBStatisticalCorrectorInput): readonly [number, number, number] {
  const pc = BigInt(input.pc >>> 0);
  const low = BigInt(Number(input.lowConfidence && (input.longestMatchPrediction !== input.alternatePrediction)));
  const high = BigInt(Number(input.highConfidence));
  const pred = BigInt(Number(input.predInter));
  const i0 = (((((pc ^ (pc >> 2n)) << 1n) ^ low) << 1n) + pred) & 0xffn;
  const i1 = (((((pc ^ (pc >> 6n)) << 1n) ^ high) << 1n) + pred) & 0xffn;
  const hitQuarter = BigInt(Math.floor((input.hitBank + 1) / 4));
  const i2 = (pred + (hitQuarter << 4n) + (high << 1n)
    + (BigInt(Number(input.lowConfidence)) << 2n)
    + (BigInt(Number(input.alternateBank !== 0)) << 3n)
    + (((pc ^ (pc >> 2n)) << 7n))) & 0xffn;
  return [Number(i0), Number(i1), Number(i2)];
}

function gehlIndexes(
  pc: bigint,
  history: bigint,
  config: GehlConfig,
): number[] {
  const address = pc;
  return config.lengths.map((length, bank) => {
    const histMask = (1n << BigInt(length)) - 1n;
    const bhist = history & histMask;
    const mixed = address ^ bhist
      ^ (bhist >> BigInt(8 - bank))
      ^ (bhist >> BigInt(16 - 2 * bank))
      ^ (bhist >> BigInt(24 - 3 * bank))
      ^ (bhist >> BigInt(32 - 3 * bank))
      ^ (bhist >> BigInt(40 - 4 * bank));
    const indexBits = config.logEntries - Number(bank >= config.lengths.length - 2);
    return Number(mixed & ((1n << BigInt(indexBits)) - 1n));
  });
}

function makeGehlTable(config: GehlConfig): Int8Array {
  const table = new Int8Array(config.lengths.length * (1 << config.logEntries));
  const entries = 1 << config.logEntries;
  for (let bank = 0; bank < config.lengths.length; bank += 1) {
    const start = bank * entries;
    // Match the author's `j < ((1 << log) - 1)` loop: the last entry remains 0.
    for (let index = 0; index < entries - 1; index += 2) table[start + index] = -1;
  }
  return table;
}

export class CBP2016TAGESCL64KBStatisticalCorrector {
  private readonly bias = new Int8Array(BIAS_SIZE);
  private readonly biasSk = new Int8Array(BIAS_SIZE);
  private readonly biasBank = new Int8Array(BIAS_SIZE);
  private readonly gehl: Record<GehlConfig['key'], Int8Array>;
  private readonly weights: Record<GehlConfig['key'] | 'B', Int8Array>;
  private readonly updateThresholds = new Int16Array(SIZE_UP);
  private updateThreshold = 35 << 3;
  private firstH = 0;
  private secondH = 0;
  private pending = new Set<object>();

  constructor() {
    for (let index = 0; index < BIAS_SIZE; index += 1) {
      switch (index & 3) {
        case 0: this.bias[index] = -32; this.biasBank[index] = -32; this.biasSk[index] = -8; break;
        case 1: this.bias[index] = 31; this.biasBank[index] = 31; this.biasSk[index] = 7; break;
        case 2: this.bias[index] = -1; this.biasBank[index] = -1; this.biasSk[index] = -32; break;
        default: this.bias[index] = 0; this.biasBank[index] = 0; this.biasSk[index] = 31; break;
      }
    }

    this.gehl = Object.fromEntries(GEHL_CONFIGS.map((config) => [config.key, makeGehlTable(config)])) as Record<GehlConfig['key'], Int8Array>;
    this.weights = Object.fromEntries([
      ...GEHL_CONFIGS.map((config) => [config.key, new Int8Array(SIZE_UPS).fill(config.key === 'IM' ? 0 : 7)] as const),
      ['B', new Int8Array(SIZE_UPS).fill(4)] as const,
    ]) as Record<GehlConfig['key'] | 'B', Int8Array>;
  }

  predict(input: CBP2016TAGESCL64KBStatisticalCorrectorInput): CBP2016TAGESCL64KBStatisticalCorrectorToken {
    if (!Number.isInteger(input.pc) || input.pc < 0 || input.pc > 0xffff_ffff) throw new RangeError('PC must be an unsigned 32-bit address.');
    if (!Number.isInteger(input.hitBank) || input.hitBank < 0 || input.hitBank > 36
      || !Number.isInteger(input.alternateBank) || input.alternateBank < 0 || input.alternateBank > 36) {
      throw new RangeError('TAGE bank identifiers must be integers in [0, 36].');
    }

    const pc = input.pc >>> 0;
    const biasInds = biasIndexes(input);
    const biasCounters = [this.bias[biasInds[0]]!, this.biasSk[biasInds[1]]!, this.biasBank[biasInds[2]]!] as const;
    const biasTranslated = biasCounters.map(translateCounter) as unknown as readonly [number, number, number];
    const biasRawSum = biasCounters.reduce((sum, value) => sum + (2 * value + 1), 0);
    const biasWeightIndex = ((pc ^ (pc >>> 2)) & (SIZE_UPS - 1)) >>> 0;
    const biasWeightApplied = (this.weights.B[biasWeightIndex] ?? 0) >= 0;
    let score = biasTranslated.reduce((sum, value) => sum + value, 0);
    if (biasWeightApplied) score *= 2;

    const histories: Readonly<Record<GehlConfig['key'], bigint>> = {
      G: input.history.globalHistory,
      P: input.history.pathHistory,
      L: input.history.localHistories[localIndex(pc)] ?? 0n,
      S: input.history.secondLocalHistories[secondLocalIndex(pc)] ?? 0n,
      T: input.history.thirdLocalHistories[thirdLocalIndex(pc)] ?? 0n,
      IM: input.history.imliHistories[input.history.imliCount] ?? 0n,
      I: BigInt(input.history.imliCount),
    };
    const indexes = {} as Record<GehlConfig['key'], readonly number[]>;
    const rawSums = {} as Record<GehlConfig['key'], number>;
    const translatedSums = {} as Record<GehlConfig['key'], number>;
    const weightIndexes = {} as Record<GehlConfig['key'], number>;
    const weightApplied = {} as Record<GehlConfig['key'], boolean>;

    for (const config of GEHL_CONFIGS) {
      const groupPc = config.key === 'G'
        ? (BigInt(pc) << 1n) + BigInt(Number(input.predInter))
        : BigInt(pc);
      const groupIndexes = gehlIndexes(groupPc, histories[config.key], config);
      const entries = 1 << config.logEntries;
      let raw = 0;
      let translated = 0;
      for (let bank = 0; bank < groupIndexes.length; bank += 1) {
        const index = bank * entries + groupIndexes[bank]!;
        const counter = this.gehl[config.key][index] ?? 0;
        raw += 2 * counter + 1;
        translated += translateCounter(counter);
      }
      const weightIndex = Number((groupPc ^ (groupPc >> 2n)) & BigInt(SIZE_UPS - 1));
      const enabled = (this.weights[config.key][weightIndex] ?? 0) >= 0;
      const weighted = (1 + Number(enabled)) * translated;
      indexes[config.key] = Object.freeze(groupIndexes);
      rawSums[config.key] = raw;
      translatedSums[config.key] = translated;
      weightIndexes[config.key] = weightIndex;
      weightApplied[config.key] = enabled;
      score += weighted;
    }

    const updateIndex = ((pc ^ (pc >>> 2)) & (SIZE_UP - 1)) >>> 0;
    const threshold = (this.updateThreshold >> 3) + (this.updateThresholds[updateIndex] ?? 0)
      + 12 * (Number(biasWeightApplied)
        + Number((this.weights.G[biasWeightIndex] ?? 0) >= 0)
        + Number(weightApplied.P) + Number(weightApplied.S) + Number(weightApplied.T)
        + Number(weightApplied.L) + Number(weightApplied.I));
    const scPrediction = score >= 0;
    let finalPrediction = input.predInter;
    if (input.predInter !== scPrediction) {
      finalPrediction = scPrediction;
      // C++ applies integer division to THRES before comparing LSUM.
      const quarterThreshold = Math.trunc(threshold / 4);
      const halfThreshold = Math.trunc(threshold / 2);
      if (input.highConfidence) {
        if (Math.abs(score) < quarterThreshold) finalPrediction = input.predInter;
        else if (Math.abs(score) < halfThreshold) finalPrediction = this.secondH < 0 ? scPrediction : input.predInter;
      }
      if (input.mediumConfidence && Math.abs(score) < quarterThreshold) {
        finalPrediction = this.firstH < 0 ? scPrediction : input.predInter;
      }
    }

    const token: CBP2016TAGESCL64KBStatisticalCorrectorToken = Object.freeze({
      pc,
      predInter: input.predInter,
      score,
      threshold,
      scPrediction,
      finalPrediction,
      highConfidence: input.highConfidence,
      mediumConfidence: input.mediumConfidence,
      lowConfidence: input.lowConfidence,
      biasIndexes: biasInds,
      biasCounters,
      biasTranslated,
      biasRawSum,
      biasWeightApplied,
      groupIndexes: Object.freeze(indexes),
      groupRawSums: Object.freeze(rawSums),
      groupTranslatedSums: Object.freeze(translatedSums),
      groupWeightIndexes: Object.freeze(weightIndexes),
      groupWeightApplied: Object.freeze(weightApplied),
    });
    this.pending.add(token);
    return token;
  }

  discard(token: CBP2016TAGESCL64KBStatisticalCorrectorToken): boolean {
    return this.pending.delete(token);
  }

  train(token: CBP2016TAGESCL64KBStatisticalCorrectorToken, actualTaken: boolean): CBP2016TAGESCL64KBStatisticalCorrectorUpdateResult {
    if (!this.pending.has(token)) throw new Error('SC token is stale, foreign, or already trained.');
    this.pending.delete(token);

    let chooserUpdated = false;
    const magnitude = Math.abs(token.score);
    const quarterThreshold = Math.trunc(token.threshold / 4);
    const halfThreshold = Math.trunc(token.threshold / 2);
    if (token.predInter !== token.scPrediction) {
      if (magnitude < token.threshold && token.highConfidence) {
        if (magnitude < halfThreshold && magnitude >= quarterThreshold) {
          this.secondH = saturatingUpdate(this.secondH, token.predInter === actualTaken, CONF_WIDTH);
          chooserUpdated = true;
        }
      }
      if (token.mediumConfidence && magnitude < quarterThreshold) {
        this.firstH = saturatingUpdate(this.firstH, token.predInter === actualTaken, CONF_WIDTH);
        chooserUpdated = true;
      }
    }

    const shouldTrain = token.scPrediction !== actualTaken || magnitude < token.threshold;
    if (!shouldTrain) {
      return Object.freeze({
        trained: false, chooserUpdated, thresholdUpdated: false, groupsUpdated: Object.freeze([]),
        biasUpdated: false, score: token.score, threshold: token.threshold,
      });
    }

    const updateIndex = ((token.pc ^ (token.pc >>> 2)) & (SIZE_UP - 1)) >>> 0;
    const partialIndex = ((token.pc ^ (token.pc >>> 2)) & (SIZE_UPS - 1)) >>> 0;
    const thresholdDirection = token.scPrediction !== actualTaken;
    this.updateThresholds[updateIndex] = clamp(
      (this.updateThresholds[updateIndex] ?? 0) + (thresholdDirection ? 1 : -1),
      -(1 << (WIDTH_RESP - 1)), (1 << (WIDTH_RESP - 1)) - 1,
    );
    this.updateThreshold = clamp(
      this.updateThreshold + (thresholdDirection ? 1 : -1),
      -(1 << (WIDTH_RES - 1)), (1 << (WIDTH_RES - 1)) - 1,
    );

    const biasXsum = token.score - (token.biasWeightApplied ? token.biasRawSum : 0);
    if (Number((biasXsum + token.biasRawSum) >= 0) !== Number(biasXsum >= 0)) {
      this.weights.B[partialIndex] = saturatingUpdate(
        this.weights.B[partialIndex] ?? 0,
        (token.biasRawSum >= 0) === actualTaken,
        E_WIDTH,
      );
    }

    this.bias[token.biasIndexes[0]] = saturatingUpdate(this.bias[token.biasIndexes[0]] ?? 0, actualTaken, PERC_WIDTH);
    this.biasSk[token.biasIndexes[1]] = saturatingUpdate(this.biasSk[token.biasIndexes[1]] ?? 0, actualTaken, PERC_WIDTH);
    this.biasBank[token.biasIndexes[2]] = saturatingUpdate(this.biasBank[token.biasIndexes[2]] ?? 0, actualTaken, PERC_WIDTH);

    const groupsUpdated: string[] = [];
    for (const config of GEHL_CONFIGS) {
      const entries = 1 << config.logEntries;
      const groupIndexes = token.groupIndexes[config.key];
      for (let bank = 0; bank < groupIndexes.length; bank += 1) {
        const index = bank * entries + groupIndexes[bank]!;
        this.gehl[config.key][index] = saturatingUpdate(this.gehl[config.key][index] ?? 0, actualTaken, PERC_WIDTH);
      }
      const rawSum = token.groupRawSums[config.key];
      const xsum = token.score - (token.groupWeightApplied[config.key] ? rawSum : 0);
      if (Number((xsum + rawSum) >= 0) !== Number(xsum >= 0)) {
        this.weights[config.key][token.groupWeightIndexes[config.key]] = saturatingUpdate(
          this.weights[config.key][token.groupWeightIndexes[config.key]] ?? 0,
          (rawSum >= 0) === actualTaken,
          E_WIDTH,
        );
      }
      groupsUpdated.push(config.key);
    }

    return Object.freeze({
      trained: true,
      chooserUpdated,
      thresholdUpdated: true,
      groupsUpdated: Object.freeze(groupsUpdated),
      biasUpdated: true,
      score: token.score,
      threshold: token.threshold,
    });
  }

  snapshot(): CBP2016TAGESCL64KBStatisticalCorrectorSnapshot {
    return Object.freeze({
      bias: this.bias.slice(),
      biasSk: this.biasSk.slice(),
      biasBank: this.biasBank.slice(),
      gehl: Object.freeze(Object.fromEntries(GEHL_CONFIGS.map((config) => [config.key, this.gehl[config.key].slice()])) as Record<GehlConfig['key'], Int8Array>),
      weights: Object.freeze(Object.fromEntries([
        ...GEHL_CONFIGS.map((config) => [config.key, this.weights[config.key].slice()] as const),
        ['B', this.weights.B.slice()] as const,
      ]) as Record<GehlConfig['key'] | 'B', Int8Array>),
      updateThresholds: this.updateThresholds.slice(),
      updateThreshold: this.updateThreshold,
      firstH: this.firstH,
      secondH: this.secondH,
    });
  }

  /** Restore SC training tables/thresholds from a predictor lifecycle checkpoint. */
  restore(snapshot: CBP2016TAGESCL64KBStatisticalCorrectorSnapshot): void {
    const valid = (value: unknown, length: number): value is Int8Array => value instanceof Int8Array && value.length === length;
    if (!snapshot || !valid(snapshot.bias, this.bias.length)
      || !valid(snapshot.biasSk, this.biasSk.length)
      || !valid(snapshot.biasBank, this.biasBank.length)
      || !(snapshot.updateThresholds instanceof Int16Array)
      || snapshot.updateThresholds.length !== this.updateThresholds.length
      || !Number.isInteger(snapshot.updateThreshold)
      || !Number.isInteger(snapshot.firstH) || !Number.isInteger(snapshot.secondH)) {
      throw new RangeError('Statistical-corrector checkpoint has an invalid shape.');
    }
    for (const config of GEHL_CONFIGS) {
      if (!valid(snapshot.gehl[config.key], this.gehl[config.key].length)
        || !valid(snapshot.weights[config.key], this.weights[config.key].length)) {
        throw new RangeError(`Statistical-corrector checkpoint is invalid for ${config.key}.`);
      }
    }
    if (!valid(snapshot.weights.B, this.weights.B.length)) {
      throw new RangeError('Statistical-corrector B-weight checkpoint is invalid.');
    }
    this.bias.set(snapshot.bias);
    this.biasSk.set(snapshot.biasSk);
    this.biasBank.set(snapshot.biasBank);
    for (const config of GEHL_CONFIGS) {
      this.gehl[config.key].set(snapshot.gehl[config.key]);
      this.weights[config.key].set(snapshot.weights[config.key]);
    }
    this.weights.B.set(snapshot.weights.B);
    this.updateThresholds.set(snapshot.updateThresholds);
    this.updateThreshold = snapshot.updateThreshold;
    this.firstH = snapshot.firstH;
    this.secondH = snapshot.secondH;
    this.pending.clear();
  }

  /** Re-register prediction tokens retained by a parent checkpoint. */
  restorePendingTokens(tokens: readonly CBP2016TAGESCL64KBStatisticalCorrectorToken[]): void {
    this.pending.clear();
    for (const token of tokens) this.pending.add(token);
  }

  reset(): void {
    const fresh = new CBP2016TAGESCL64KBStatisticalCorrector();
    this.bias.set(fresh.bias);
    this.biasSk.set(fresh.biasSk);
    this.biasBank.set(fresh.biasBank);
    for (const config of GEHL_CONFIGS) this.gehl[config.key].set(fresh.gehl[config.key]);
    for (const config of GEHL_CONFIGS) this.weights[config.key].set(fresh.weights[config.key]);
    this.weights.B.set(fresh.weights.B);
    this.updateThresholds.set(fresh.updateThresholds);
    this.updateThreshold = fresh.updateThreshold;
    this.firstH = fresh.firstH;
    this.secondH = fresh.secondH;
    this.pending.clear();
  }
}
