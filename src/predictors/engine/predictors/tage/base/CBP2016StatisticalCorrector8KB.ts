/**
 * CBP-2016 8KB TAGE-SC-L statistical-corrector profile.
 *
 * Ported at the branch-direction software abstraction from the public gem5
 * TAGE_SC_L_8KB statistical-corrector implementation. It preserves the
 * published 8KB SC table families, GEHL indexing/aggregation, bias banks,
 * confidence-gated override, threshold adaptation and committed history
 * updates. It does not claim that the package's separate TAGE core has the
 * matching 8KB interleaved/partially-associative geometry.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { TageToken } from './TAGECore.js';

const TABLE_LOG = 7;
const TABLE_SIZE = 1 << TABLE_LOG;
const TABLE_MASK = TABLE_SIZE - 1;
const LOCAL_HISTORY_ENTRIES = 64;
const LOCAL_HISTORY_MASK = LOCAL_HISTORY_ENTRIES - 1;
const LOCAL_HISTORY_INDEX_SHIFT = 2;
const IMI_HISTORY_MAX = 0xff;
const SC_COUNTER_BITS = 6;
const EXTRA_WEIGHT_BITS = 6;
const UPDATE_THRESHOLD_BITS = 12;
const PER_PC_THRESHOLD_BITS = 8;
const CHOOSER_BITS = 7;
const COUNTER_INITIALIZATION = -1;

const GROUPS = {
  global: { lengths: [6, 3], logEntries: 7 },
  backward: { lengths: [16, 8], logEntries: 7 },
  local: { lengths: [6, 3], logEntries: 7 },
  imli: { lengths: [8], logEntries: 7 },
} as const;

const LOCAL_HISTORY_BITS = GROUPS.local.lengths[0];
const HISTORY_MASK_64 = (1n << 64n) - 1n;

type GroupName = keyof typeof GROUPS;

interface GroupToken {
  readonly indices: readonly number[];
  readonly rawSum: number;
  readonly weightIndex: number;
  readonly weightPositive: boolean;
}

export interface CBP2016StatisticalToken {
  readonly pc: number;
  readonly target: number;
  readonly basePrediction: boolean;
  readonly score: number;
  readonly confidence: number;
  readonly threshold: number;
  readonly correctionPrediction: boolean;
  readonly usedCorrection: boolean;
  readonly highConfidence: boolean;
  readonly mediumConfidence: boolean;
  readonly lowConfidence: boolean;
  readonly biasIndex: number;
  readonly biasSkIndex: number;
  readonly biasBankIndex: number;
  readonly biasSum: number;
  readonly biasWeightIndex: number;
  readonly biasWeightPositive: boolean;
  readonly groups: Readonly<Record<GroupName, GroupToken>>;
  readonly localHistoryIndex: number;
  readonly localHistorySnapshot: bigint;
  readonly historyCheckpoint: CBP2016StatisticalHistorySnapshot;
  readonly globalHistorySnapshot: bigint;
  readonly backwardHistorySnapshot: bigint;
  readonly imliCountSnapshot: number;
  readonly firstChooserNegative: boolean;
  readonly secondChooserNegative: boolean;
  readonly chooserFirstUpdated: boolean;
  readonly chooserSecondUpdated: boolean;
  readonly branchWasBackward: boolean;
}

/** Full speculative SC-history checkpoint retained per in-flight branch. */
export interface CBP2016StatisticalHistorySnapshot {
  readonly globalHistory: bigint;
  readonly backwardHistory: bigint;
  readonly imliCount: number;
  readonly pathHistory: bigint;
  readonly localHistories: readonly bigint[];
}

function saturatingSigned(current: number, increment: boolean, bits: number): number {
  const minimum = -(1 << (bits - 1));
  const maximum = (1 << (bits - 1)) - 1;
  return Math.max(minimum, Math.min(maximum, current + (increment ? 1 : -1)));
}

function createGehlTables(lengths: readonly number[]): Int8Array[] {
  return lengths.map(() => {
    const table = new Int8Array(TABLE_SIZE);
    for (let index = 0; index < TABLE_SIZE; index++) {
      table[index] = (index & 1) === 0 ? COUNTER_INITIALIZATION : 0;
    }
    return table;
  });
}

function createGehlWeights(): Int8Array {
  // logSizeUp=6 in the 8KB profile; logSizeUps=logSizeUp/2=3.
  return new Int8Array(1 << 3).fill(7);
}

/**
 * Exact 8KB gem5/Seznec GEHL index for a conditional branch PC.
 * `i` is the zero-based GEHL table number; `instShiftAmt=2` for MIPS32.
 */
export function cbp2016ScGehlIndex(
  pc: number,
  history: bigint,
  historyLength: number,
  i: number,
  instShiftAmt = 2,
): number {
  const shiftedPc = BigInt((pc >>> instShiftAmt) >>> 0);
  const boundedHistory = history & ((1n << BigInt(historyLength)) - 1n);
  const shifts = [
    8 - i,
    16 - 2 * i,
    24 - 3 * i,
    32 - 3 * i,
    40 - 4 * i,
  ];
  let value = shiftedPc ^ boundedHistory;
  for (const shift of shifts) value ^= boundedHistory >> BigInt(shift);
  return Number(value & BigInt(TABLE_MASK));
}

/** gem5 SC local-history table indexing: (PC >> 2) XOR ((PC >> 2) >> 2). */
export function cbp2016ScLocalHistoryIndex(pc: number, instShiftAmt = 2): number {
  const shiftedPc = (pc >>> instShiftAmt) >>> 0;
  return (shiftedPc ^ (shiftedPc >>> LOCAL_HISTORY_INDEX_SHIFT)) & LOCAL_HISTORY_MASK;
}

/** getIndUpd() in gem5 StatisticalCorrector. */
export function cbp2016ScUpdateThresholdIndex(pc: number, instShiftAmt = 2): number {
  const shiftedPc = (pc >>> instShiftAmt) >>> 0;
  return (shiftedPc ^ (shiftedPc >>> 2)) & 63;
}

/** getIndUpds() in gem5 StatisticalCorrector. */
export function cbp2016ScWeightIndex(pc: number, instShiftAmt = 2): number {
  const shiftedPc = (pc >>> instShiftAmt) >>> 0;
  return (shiftedPc ^ (shiftedPc >>> 2)) & 7;
}

/** getIndBias() from gem5 StatisticalCorrector. */
export function cbp2016ScBiasIndex(
  pc: number,
  lowConfidence: boolean,
  biasBit: boolean,
  basePrediction: boolean,
  instShiftAmt = 2,
): number {
  const shiftedPc = (pc >>> instShiftAmt) >>> 0;
  return (((((shiftedPc ^ (shiftedPc >>> 2)) << 1)
    ^ Number(lowConfidence && biasBit)) << 1) + Number(basePrediction)) & TABLE_MASK;
}

/** getIndBiasSK() from gem5 StatisticalCorrector. */
export function cbp2016ScBiasSkIndex(
  pc: number,
  highConfidence: boolean,
  basePrediction: boolean,
  instShiftAmt = 2,
): number {
  const shiftedPc = (pc >>> instShiftAmt) >>> 0;
  return (((((shiftedPc ^ (shiftedPc >>> (TABLE_LOG - 2))) << 1)
    ^ Number(highConfidence)) << 1) + Number(basePrediction)) & TABLE_MASK;
}

/** getIndBiasBank() from TAGE_SC_L_8KB_StatisticalCorrector. */
export function cbp2016ScBiasBankIndex(
  basePrediction: boolean,
  hitBank: number,
  highConfidence: boolean,
  lowConfidence: boolean,
  alternateBank: number,
): number {
  return (Number(basePrediction)
    + (Math.floor((hitBank + 1) / 4) << 4)
    + (Number(highConfidence) << 1)
    + (Number(lowConfidence) << 2)
    + (Number(alternateBank !== 0) << 3)) & TABLE_MASK;
}

function gehlCounterScore(counter: number): number {
  return 2 * counter + 1;
}


export class CBP2016StatisticalCorrector8KB {
  private readonly tables: Record<GroupName, Int8Array[]> = {
    global: createGehlTables(GROUPS.global.lengths),
    backward: createGehlTables(GROUPS.backward.lengths),
    local: createGehlTables(GROUPS.local.lengths),
    imli: createGehlTables(GROUPS.imli.lengths),
  };

  private readonly weights: Record<GroupName, Int8Array> = {
    global: createGehlWeights(),
    backward: createGehlWeights(),
    local: createGehlWeights(),
    imli: createGehlWeights(),
  };

  private readonly bias = new Int8Array(1 << TABLE_LOG);
  private readonly biasSk = new Int8Array(1 << TABLE_LOG);
  private readonly biasBank = new Int8Array(1 << TABLE_LOG);
  private readonly localHistories = new BigUint64Array(LOCAL_HISTORY_ENTRIES);
  private readonly perPcUpdateThreshold = new Int8Array(1 << 6);
  private readonly biasWeights = new Int8Array(1 << 3).fill(4);

  private globalHistory = 0n;
  private backwardHistory = 0n;
  private imliCount = 0;
  private pathHistory = 0n;
  private updateThreshold = 35 << 3;
  private firstChooser = 0;
  private secondChooser = 0;

  constructor() {
    for (let index = 0; index < this.bias.length; index++) {
      switch (index & 3) {
        case 0:
          this.bias[index] = -32;
          this.biasSk[index] = -8;
          this.biasBank[index] = -32;
          break;
        case 1:
          this.bias[index] = 31;
          this.biasSk[index] = 7;
          this.biasBank[index] = 31;
          break;
        case 2:
          this.bias[index] = -1;
          this.biasSk[index] = -32;
          this.biasBank[index] = -1;
          break;
        default:
          this.bias[index] = 0;
          this.biasSk[index] = 31;
          this.biasBank[index] = 0;
          break;
      }
    }
  }

  predict(branch: BranchInfo, basePrediction: boolean, tage: TageToken): CBP2016StatisticalToken {
    const pc = branch.pc >>> 0;
    const localHistoryIndex = cbp2016ScLocalHistoryIndex(pc);
    const localHistorySnapshot = this.localHistories[localHistoryIndex] ?? 0n;
    const historyCheckpoint = this.snapshotHistory();
    const branchWasBackward = (branch.targetAddress >>> 0) < pc;

    // TAGE_SC_L uses the tagged provider counter when one exists. With no
    // tagged hit, gem5 derives high/low confidence from the 2-bit bimodal
    // prediction+hysteresis pair instead of treating it as no confidence.
    const highConfidence = tage.provider >= 0
      ? Math.abs(2 * tage.providerCounter + 1) >= 7
      : (tage.baseCounter === 0 || tage.baseCounter === 3);
    const mediumConfidence = tage.provider >= 0
      && Math.abs(2 * tage.providerCounter + 1) === 5;
    const lowConfidence = tage.provider >= 0
      ? Math.abs(2 * tage.providerCounter + 1) === 1
      : !highConfidence;
    const hitBank = tage.provider + 1; // gem5 uses bank 0 for the bimodal base.
    const alternateBank = tage.alternateProvider + 1;
    const longestMatchPrediction = tage.providerPrediction
      ?? (tage.provider >= 0 ? tage.providerCounter >= 0 : tage.baseCounter >= 2);
    const biasBit = longestMatchPrediction !== tage.alternate;

    const biasIndex = cbp2016ScBiasIndex(pc, lowConfidence, biasBit, basePrediction);
    const biasSkIndex = cbp2016ScBiasSkIndex(pc, highConfidence, basePrediction);
    const biasBankIndex = cbp2016ScBiasBankIndex(
      basePrediction, hitBank, highConfidence, lowConfidence, alternateBank,
    );

    const biasValues = [
      gehlCounterScore(this.bias[biasIndex] ?? 0),
      gehlCounterScore(this.biasSk[biasSkIndex] ?? 0),
      gehlCounterScore(this.biasBank[biasBankIndex] ?? 0),
    ];
    const biasSum = biasValues.reduce((sum, value) => sum + value, 0);
    const biasWeightIndex = cbp2016ScWeightIndex(pc);
    const biasWeightPositive = (this.biasWeights[biasWeightIndex] ?? 0) >= 0;
    let score = (biasWeightPositive ? 2 : 1) * biasSum;

    const groups = {} as Record<GroupName, GroupToken>;
    for (const groupName of Object.keys(GROUPS) as GroupName[]) {
      const group = GROUPS[groupName];
      const history = groupName === 'global'
        ? this.globalHistory
        : groupName === 'backward'
          ? this.backwardHistory
          : groupName === 'local'
            ? BigInt(localHistorySnapshot)
            : BigInt(this.imliCount);
      const indices = group.lengths.map((length, bank) => cbp2016ScGehlIndex(pc, history, length, bank));
      const rawSum = indices.reduce((sum, index, bank) => {
        return sum + gehlCounterScore(this.tables[groupName][bank]?.[index] ?? 0);
      }, 0);
      const weightIndex = cbp2016ScWeightIndex(pc);
      const weightPositive = (this.weights[groupName][weightIndex] ?? 0) >= 0;
      score += (weightPositive ? 2 : 1) * rawSum;
      groups[groupName] = { indices, rawSum, weightIndex, weightPositive };
    }

    const updateIndex = cbp2016ScUpdateThresholdIndex(pc);
    const threshold = (this.updateThreshold >> 3) + (this.perPcUpdateThreshold[updateIndex] ?? 0);
    const correctionPrediction = score >= 0;
    let usedCorrection = false;
    let chooserFirstUpdated = false;
    let chooserSecondUpdated = false;

    if (basePrediction !== correctionPrediction) {
      usedCorrection = true;
      if (highConfidence) {
        if (Math.abs(score) < threshold / 4) {
          usedCorrection = false;
        } else if (Math.abs(score) < threshold / 2) {
          usedCorrection = this.secondChooser < 0;
          chooserSecondUpdated = true;
        }
      }
      if (mediumConfidence && Math.abs(score) < threshold / 4) {
        usedCorrection = this.firstChooser < 0;
        chooserFirstUpdated = true;
      }
    }

    return {
      pc,
      target: branch.targetAddress >>> 0,
      basePrediction,
      score,
      confidence: Math.min(1, Math.abs(score) / Math.max(1, Math.abs(threshold))),
      threshold,
      correctionPrediction,
      usedCorrection,
      highConfidence,
      mediumConfidence,
      lowConfidence,
      biasIndex,
      biasSkIndex,
      biasBankIndex,
      biasSum,
      biasWeightIndex,
      biasWeightPositive,
      groups,
      localHistoryIndex,
      localHistorySnapshot,
      historyCheckpoint,
      globalHistorySnapshot: this.globalHistory,
      backwardHistorySnapshot: this.backwardHistory,
      imliCountSnapshot: this.imliCount,
      firstChooserNegative: this.firstChooser < 0,
      secondChooserNegative: this.secondChooser < 0,
      chooserFirstUpdated,
      chooserSecondUpdated,
      branchWasBackward,
    };
  }

  shouldOverride(token: CBP2016StatisticalToken): boolean {
    return token.usedCorrection;
  }

  update(token: CBP2016StatisticalToken, actualTaken: boolean): void {
    // gem5 recomputes the SC sum at resolution when speculative histories are
    // enabled. History inputs remain the prediction-time snapshots in token,
    // while aliased table counters and chooser state are read live.
    const live = this.recomputeLiveScore(token);
    const scorePrediction = live.score >= 0;
    const scoreWrong = scorePrediction !== actualTaken;
    const train = scoreWrong || Math.abs(live.score) < live.threshold;

    if (token.basePrediction !== scorePrediction) {
      if (token.highConfidence
        && Math.abs(live.score) < live.threshold / 2
        && Math.abs(live.score) >= live.threshold / 4) {
        this.secondChooser = saturatingSigned(
          this.secondChooser, token.basePrediction === actualTaken, CHOOSER_BITS,
        );
      }
      if (token.mediumConfidence && Math.abs(live.score) < live.threshold / 4) {
        this.firstChooser = saturatingSigned(
          this.firstChooser, token.basePrediction === actualTaken, CHOOSER_BITS,
        );
      }
    }

    if (!train) return;

    const direction = actualTaken;
    this.updateThreshold = saturatingSigned(this.updateThreshold, scoreWrong, UPDATE_THRESHOLD_BITS);
    const thresholdIndex = cbp2016ScUpdateThresholdIndex(token.pc);
    this.perPcUpdateThreshold[thresholdIndex] = saturatingSigned(
      this.perPcUpdateThreshold[thresholdIndex] ?? 0,
      scoreWrong,
      PER_PC_THRESHOLD_BITS,
    );

    const biasIndexValues = [token.biasIndex, token.biasSkIndex, token.biasBankIndex];
    const biasTables = [this.bias, this.biasSk, this.biasBank];
    const currentBiasSum = biasIndexValues.reduce((sum, index, slot) => {
      return sum + gehlCounterScore(biasTables[slot]?.[index] ?? 0);
    }, 0);
    const currentBiasWeightPositive = (this.biasWeights[token.biasWeightIndex] ?? 0) >= 0;
    const withoutBias = live.score - (currentBiasWeightPositive ? currentBiasSum : 0);
    if ((withoutBias + currentBiasSum >= 0) !== (withoutBias >= 0)) {
      this.biasWeights[token.biasWeightIndex] = saturatingSigned(
        this.biasWeights[token.biasWeightIndex] ?? 0,
        (currentBiasSum >= 0) === direction,
        EXTRA_WEIGHT_BITS,
      );
    }
    for (let slot = 0; slot < biasTables.length; slot++) {
      const table = biasTables[slot]!;
      const index = biasIndexValues[slot]!;
      table[index] = saturatingSigned(table[index] ?? 0, direction, SC_COUNTER_BITS);
    }

    for (const groupName of Object.keys(GROUPS) as GroupName[]) {
      const groupToken = token.groups[groupName];
      const groupTables = this.tables[groupName];
      const weightTable = this.weights[groupName];
      const weightIndex = groupToken.weightIndex;
      const currentRawSum = groupToken.indices.reduce((sum, index, bank) => {
        return sum + gehlCounterScore(groupTables[bank]?.[index] ?? 0);
      }, 0);
      const currentWeightPositive = (weightTable[weightIndex] ?? 0) >= 0;
      const withoutGroup = live.score - (currentWeightPositive ? currentRawSum : 0);
      if ((withoutGroup + currentRawSum >= 0) !== (withoutGroup >= 0)) {
        weightTable[weightIndex] = saturatingSigned(
          weightTable[weightIndex] ?? 0,
          (currentRawSum >= 0) === direction,
          EXTRA_WEIGHT_BITS,
        );
      }
      for (let bank = 0; bank < groupToken.indices.length; bank++) {
        const index = groupToken.indices[bank]!;
        const table = groupTables[bank]!;
        table[index] = saturatingSigned(table[index] ?? 0, direction, SC_COUNTER_BITS);
      }
    }
  }

  /** Update the SC path-history mirror for a non-conditional control transfer. */
  observePathHistory(pathHistory: bigint): void {
    this.pathHistory = pathHistory & 0xffff_ffffn;
  }

  /** Apply the branch's predicted direction to SC histories at prediction time. */
  speculativeHistoryUpdate(
    token: CBP2016StatisticalToken,
    outcome: boolean,
    pathHistory: bigint,
  ): void {
    this.globalHistory = ((this.globalHistory << 1n) | BigInt(outcome)) & HISTORY_MASK_64;
    const backwardOutcome = token.branchWasBackward && outcome;
    this.backwardHistory = ((this.backwardHistory << 1n) | BigInt(backwardOutcome)) & HISTORY_MASK_64;
    if (token.branchWasBackward) {
      this.imliCount = outcome ? Math.min(IMI_HISTORY_MAX, this.imliCount + 1) : 0;
    }
    this.localHistories[token.localHistoryIndex] =
      ((this.localHistories[token.localHistoryIndex] ?? 0n) << 1n | BigInt(outcome)) & HISTORY_MASK_64;
    this.pathHistory = pathHistory & 0xffff_ffffn;
  }

  /** Restore every SC history family to the branch's pre-prediction state. */
  restoreHistory(token: CBP2016StatisticalToken): void {
    const snapshot = token.historyCheckpoint;
    this.globalHistory = snapshot.globalHistory;
    this.backwardHistory = snapshot.backwardHistory;
    this.imliCount = snapshot.imliCount;
    this.pathHistory = snapshot.pathHistory;
    this.localHistories.set(snapshot.localHistories);
  }


  private localHistoryDigest(): string {
    let digest = 0xcbf29ce484222325n;
    for (const value of this.localHistories) {
      digest ^= value;
      digest = (digest * 0x100000001b3n) & HISTORY_MASK_64;
    }
    return digest.toString(16);
  }

  private snapshotHistory(): CBP2016StatisticalHistorySnapshot {
    return {
      globalHistory: this.globalHistory,
      backwardHistory: this.backwardHistory,
      imliCount: this.imliCount,
      pathHistory: this.pathHistory,
      localHistories: Array.from(this.localHistories),
    };
  }

  private recomputeLiveScore(token: CBP2016StatisticalToken): { score: number; threshold: number } {
    const biasSum = [
      gehlCounterScore(this.bias[token.biasIndex] ?? 0),
      gehlCounterScore(this.biasSk[token.biasSkIndex] ?? 0),
      gehlCounterScore(this.biasBank[token.biasBankIndex] ?? 0),
    ].reduce((sum, value) => sum + value, 0);
    const biasContribution = (this.biasWeights[token.biasWeightIndex] ?? 0) >= 0
      ? biasSum * 2 : biasSum;

    let score = biasContribution;
    for (const groupName of Object.keys(GROUPS) as GroupName[]) {
      const groupToken = token.groups[groupName];
      const tableSet = this.tables[groupName];
      const rawSum = groupToken.indices.reduce((sum, index, bank) => {
        return sum + gehlCounterScore(tableSet[bank]?.[index] ?? 0);
      }, 0);
      const weightPositive = (this.weights[groupName][groupToken.weightIndex] ?? 0) >= 0;
      score += (weightPositive ? 2 : 1) * rawSum;
    }
    const threshold = (this.updateThreshold >> 3)
      + (this.perPcUpdateThreshold[cbp2016ScUpdateThresholdIndex(token.pc)] ?? 0);
    return { score, threshold };
  }

  /** Complete mutable state for source-differential tests (not part of the app API). */
  getReferenceState(): Readonly<Record<string, unknown>> {
    return {
      tables: Object.fromEntries((Object.keys(GROUPS) as GroupName[]).map((groupName) => [
        groupName, this.tables[groupName].map((table) => Array.from(table)),
      ])),
      weights: Object.fromEntries((Object.keys(GROUPS) as GroupName[]).map((groupName) => [
        groupName, Array.from(this.weights[groupName]),
      ])),
      bias: Array.from(this.bias),
      biasSk: Array.from(this.biasSk),
      biasBank: Array.from(this.biasBank),
      perPcUpdateThreshold: Array.from(this.perPcUpdateThreshold),
      biasWeights: Array.from(this.biasWeights),
      updateThreshold: this.updateThreshold,
      firstChooser: this.firstChooser,
      secondChooser: this.secondChooser,
      globalHistory: this.globalHistory.toString(),
      backwardHistory: this.backwardHistory.toString(),
      imliCount: this.imliCount,
      pathHistory: this.pathHistory.toString(),
      localHistories: Array.from(this.localHistories, (value) => value.toString()),
    };
  }

  getDiagnostics(): Readonly<Record<string, unknown>> {
    return {
      profile: 'CBP-2016-8KB',
      tableEntries: TABLE_SIZE,
      historyLengths: {
        global: [...GROUPS.global.lengths],
        backward: [...GROUPS.backward.lengths],
        local: [...GROUPS.local.lengths],
        imli: [...GROUPS.imli.lengths],
      },
      tableCounts: {
        global: this.tables.global.length,
        backward: this.tables.backward.length,
        local: this.tables.local.length,
        imli: this.tables.imli.length,
      },
      weightEntries: 1 << 3,
      biasEntries: this.bias.length,
      localHistoryEntries: LOCAL_HISTORY_ENTRIES,
      localHistoryBits: LOCAL_HISTORY_BITS,
      localHistoryIndexShift: LOCAL_HISTORY_INDEX_SHIFT,
      updateThresholdEntries: this.perPcUpdateThreshold.length,
      updateThreshold: this.updateThreshold,
      backwardHistory: this.backwardHistory.toString(16),
      globalHistory: this.globalHistory.toString(16),
      imliCount: this.imliCount,
      pathHistory: this.pathHistory.toString(16),
      localHistoryDigest: this.localHistoryDigest(),
    };
  }

  reset(): void {
    for (const groupName of Object.keys(GROUPS) as GroupName[]) {
      const tables = this.tables[groupName];
      for (const table of tables) {
        for (let index = 0; index < table.length; index++) {
          table[index] = (index & 1) === 0 ? COUNTER_INITIALIZATION : 0;
        }
      }
      this.weights[groupName].fill(7);
    }
    this.localHistories.fill(0n);
    this.perPcUpdateThreshold.fill(0);
    this.biasWeights.fill(4);
    for (let index = 0; index < this.bias.length; index++) {
      switch (index & 3) {
        case 0: this.bias[index] = -32; this.biasSk[index] = -8; this.biasBank[index] = -32; break;
        case 1: this.bias[index] = 31; this.biasSk[index] = 7; this.biasBank[index] = 31; break;
        case 2: this.bias[index] = -1; this.biasSk[index] = -32; this.biasBank[index] = -1; break;
        default: this.bias[index] = 0; this.biasSk[index] = 31; this.biasBank[index] = 0; break;
      }
    }
    this.globalHistory = 0n;
    this.backwardHistory = 0n;
    this.imliCount = 0;
    this.pathHistory = 0n;
    this.updateThreshold = 35 << 3;
    this.firstChooser = 0;
    this.secondChooser = 0;
  }
}
