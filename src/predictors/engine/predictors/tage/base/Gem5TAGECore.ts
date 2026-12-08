/**
 * gem5 TAGEBase port for the pinned stable source revision.
 *
 * This is the MIPS32 profile used by this project: the gem5 source equations
 * and table parameters are retained, with instShiftAmt=2 for fixed-width
 * 32-bit MIPS instructions. The random stream is injectable/deterministic so
 * the TypeScript and test-only C++ reference can consume identical draws.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';

export interface Gem5TAGEProfile {
  readonly name: 'tage' | 'l-tage';
  readonly nHistoryTables: number;
  readonly minHistory: number;
  readonly maxHistory: number;
  readonly baseLogSize: number;
  readonly tagWidths: readonly number[];
  readonly logTableSizes: readonly number[];
  readonly logUResetPeriod: number;
  readonly initialTCounter: number;
}

export const GEM5_TAGE_PROFILE: Gem5TAGEProfile = Object.freeze({
  name: 'tage',
  nHistoryTables: 7,
  minHistory: 5,
  maxHistory: 130,
  baseLogSize: 13,
  tagWidths: [0, 9, 9, 10, 10, 11, 11, 12],
  logTableSizes: [13, 9, 9, 9, 9, 9, 9, 9],
  logUResetPeriod: 18,
  initialTCounter: 1 << 17,
});

export const GEM5_L_TAGE_PROFILE: Gem5TAGEProfile = Object.freeze({
  name: 'l-tage',
  nHistoryTables: 12,
  minHistory: 4,
  maxHistory: 640,
  baseLogSize: 14,
  tagWidths: [0, 7, 7, 8, 8, 9, 10, 11, 12, 12, 13, 14, 15],
  logTableSizes: [14, 10, 10, 11, 11, 11, 11, 10, 10, 10, 10, 9, 9],
  logUResetPeriod: 19,
  initialTCounter: 1 << 18,
});

interface TaggedEntry {
  tag: number;
  counter: number;
  useful: number;
}

interface FoldedState {
  readonly indices: number[];
  readonly tag0: number[];
  readonly tag1: number[];
}

export interface Gem5TAGEBranchState {
  readonly baseIndex: number;
  readonly basePrediction: boolean;
  readonly hitBank: number;
  readonly hitBankIndex: number;
  readonly alternateBank: number;
  readonly alternateBankIndex: number;
  readonly alternatePrediction: boolean;
  readonly longestMatchPrediction: boolean;
  readonly pseudoNewAllocation: boolean;
  readonly tagePrediction: boolean;
  readonly provider: 'bimodal' | 'longest-match' | 'alternate-tagged' | 'alternate-bimodal';
  readonly providerCounter: number;
  readonly providerUseful: number;
  readonly indices: readonly number[];
  readonly tags: readonly number[];
  readonly pathHistoryBefore: number;
  readonly foldedBefore: FoldedState;
}

export interface Gem5TAGEPrediction {
  readonly prediction: boolean;
  readonly state: Gem5TAGEBranchState;
  readonly debugInfo: Readonly<Record<string, unknown>>;
}

/** Deterministic xorshift32 stream; tests feed the same stream to C++/TS. */
class PredictorRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x6d2b79f5;
  }

  next(): number {
    let value = this.state;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    this.state = value >>> 0;
    return this.state;
  }

  reset(seed: number): void {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x6d2b79f5;
  }

  get currentState(): number { return this.state >>> 0; }
}

function makeFoldState(): FoldedState {
  return { indices: [], tag0: [], tag1: [] };
}

function cloneFoldState(state: FoldedState): FoldedState {
  return { indices: [...state.indices], tag0: [...state.tag0], tag1: [...state.tag1] };
}

function signedCounterUpdate(counter: number, taken: boolean, bits: number): number {
  const maximum = (1 << (bits - 1)) - 1;
  const minimum = -(1 << (bits - 1));
  return taken ? Math.min(maximum, counter + 1) : Math.max(minimum, counter - 1);
}

function unsignedCounterUpdate(counter: number, up: boolean, bits: number): number {
  const maximum = (1 << bits) - 1;
  return up ? Math.min(maximum, counter + 1) : Math.max(0, counter - 1);
}

/** Exact TAGEBase prediction tables, folded histories, allocation and updates. */
export class Gem5TAGECore {
  readonly profile: Gem5TAGEProfile;
  readonly historyLengths: readonly number[];
  readonly baseEntries: number;
  readonly taggedEntriesPerBank: readonly number[];
  readonly pathHistoryBits = 16;

  private readonly instShiftAmt: number;
  private readonly basePrediction: Uint8Array;
  private readonly baseHysteresis: Uint8Array;
  private readonly taggedTables: TaggedEntry[][];
  private readonly useAltPredForNewlyAllocated = new Int8Array(1);
  private readonly folded: FoldedState;
  private readonly random: PredictorRandom;
  private readonly randomSeed: number;
  private readonly logUResetPeriod: number;
  private readonly maxNumAlloc = 1;
  private readonly useAltOnNaBits = 4;
  private pathHistory = 0;
  private tCounter: number;
  private resolvedBranches = 0;
  private usefulnessResets = 0;

  constructor(profile: Gem5TAGEProfile, instShiftAmt = 2, randomSeed = 0x6d2b79f5) {
    this.profile = profile;
    if (!Number.isInteger(instShiftAmt) || instShiftAmt < 0 || instShiftAmt > 2) {
      throw new RangeError('instShiftAmt must be an integer from 0 to 2.');
    }
    this.instShiftAmt = instShiftAmt;
    this.baseEntries = 1 << profile.baseLogSize;
    this.taggedEntriesPerBank = profile.logTableSizes.slice(1).map((width) => 1 << width);
    this.basePrediction = new Uint8Array(this.baseEntries);
    this.baseHysteresis = new Uint8Array(this.baseEntries >> 2);
    this.baseHysteresis.fill(1);

    this.historyLengths = this.calculateHistoryLengths(profile);
    this.taggedTables = this.taggedEntriesPerBank.map((size) =>
      Array.from({ length: size }, () => ({ tag: 0, counter: 0, useful: 0 })),
    );
    this.folded = makeFoldState();
    for (let bank = 1; bank <= profile.nHistoryTables; bank++) {
      this.folded.indices[bank] = 0;
      this.folded.tag0[bank] = 0;
      this.folded.tag1[bank] = 0;
    }
    this.randomSeed = randomSeed >>> 0;
    this.random = new PredictorRandom(this.randomSeed);
    this.logUResetPeriod = profile.logUResetPeriod;
    this.tCounter = profile.initialTCounter;
  }

  predict(branch: BranchInfo): Gem5TAGEPrediction {
    const shiftedPc = branch.pc >>> this.instShiftAmt;
    const baseIndex = shiftedPc & (this.baseEntries - 1);
    const basePrediction = this.basePrediction[baseIndex] === 1;
    const indices = new Array<number>(this.profile.nHistoryTables + 1).fill(0);
    const tags = new Array<number>(this.profile.nHistoryTables + 1).fill(0);

    for (let bank = 1; bank <= this.profile.nHistoryTables; bank++) {
      indices[bank] = this.globalIndex(shiftedPc, bank);
      tags[bank] = this.globalTag(shiftedPc, bank);
    }

    let hitBank = 0;
    let hitBankIndex = 0;
    for (let bank = this.profile.nHistoryTables; bank > 0; bank--) {
      const entry = this.taggedTables[bank - 1]![indices[bank]!]!;
      if (entry.tag === tags[bank]) {
        hitBank = bank;
        hitBankIndex = indices[bank]!;
        break;
      }
    }

    let alternateBank = 0;
    let alternateBankIndex = 0;
    for (let bank = hitBank - 1; bank > 0; bank--) {
      const entry = this.taggedTables[bank - 1]![indices[bank]!]!;
      if (entry.tag === tags[bank]) {
        alternateBank = bank;
        alternateBankIndex = indices[bank]!;
        break;
      }
    }

    let alternatePrediction = basePrediction;
    let longestMatchPrediction = basePrediction;
    let pseudoNewAllocation = false;
    let tagePrediction = basePrediction;
    let provider: Gem5TAGEBranchState['provider'] = 'bimodal';
    let providerCounter = 0;
    let providerUseful = 0;

    if (hitBank > 0) {
      if (alternateBank > 0) {
        const alternateEntry = this.taggedTables[alternateBank - 1]![indices[alternateBank]!]!;
        alternatePrediction = alternateEntry.counter >= 0;
      }
      const providerEntry = this.taggedTables[hitBank - 1]![hitBankIndex]!;
      longestMatchPrediction = providerEntry.counter >= 0;
      providerCounter = providerEntry.counter;
      providerUseful = providerEntry.useful;
      pseudoNewAllocation = Math.abs(2 * providerEntry.counter + 1) <= 1;

      if (this.useAltPredForNewlyAllocated[0]! < 0 || !pseudoNewAllocation) {
        tagePrediction = longestMatchPrediction;
        provider = 'longest-match';
      } else {
        tagePrediction = alternatePrediction;
        provider = alternateBank > 0 ? 'alternate-tagged' : 'alternate-bimodal';
      }
    }

    const state: Gem5TAGEBranchState = {
      baseIndex,
      basePrediction,
      hitBank,
      hitBankIndex,
      alternateBank,
      alternateBankIndex,
      alternatePrediction,
      longestMatchPrediction,
      pseudoNewAllocation,
      tagePrediction,
      provider,
      providerCounter,
      providerUseful,
      indices,
      tags,
      pathHistoryBefore: this.pathHistory,
      foldedBefore: cloneFoldState(this.folded),
    };

    return {
      prediction: tagePrediction,
      state,
      debugInfo: {
        profile: this.profile.name,
        historyLengths: this.historyLengths,
        baseIndex,
        hitBank,
        hitBankIndex,
        alternateBank,
        alternateBankIndex,
        provider,
        providerCounter,
        providerUseful,
        basePrediction,
        alternatePrediction,
        longestMatchPrediction,
        pseudoNewAllocation,
        useAltOnNa: this.useAltPredForNewlyAllocated[0],
        foldedIndices: this.folded.indices.slice(1),
        foldedTags0: this.folded.tag0.slice(1),
        foldedTags1: this.folded.tag1.slice(1),
        indices: indices.slice(1),
        tags: tags.slice(1),
        pathHistory: this.pathHistory,
        resolvedBranches: this.resolvedBranches,
        usefulnessResets: this.usefulnessResets,
      },
    };
  }

  /** Appends a predicted/resolved history bit and this branch's PC path bit. */
  advanceHistory(pc: number, outcome: boolean, historyBefore: bigint): void {
    this.updateFoldedHistories(outcome, historyBefore);
    const pathBit = (pc >>> this.instShiftAmt) & 1;
    this.pathHistory = ((this.pathHistory << 1) | pathBit) & ((1 << this.pathHistoryBits) - 1);
  }

  /** Restores the exact prediction checkpoint and applies the resolved outcome. */
  recover(state: Gem5TAGEBranchState, pc: number, actualTaken: boolean, historyBefore: bigint): void {
    this.pathHistory = state.pathHistoryBefore;
    this.restoreFolded(state.foldedBefore);
    this.advanceHistory(pc, actualTaken, historyBefore);
  }

  update(state: Gem5TAGEBranchState, actualTaken: boolean): void {
    // TAGE::update consumes one random value for each resolved conditional branch.
    const randomAllocationChoice = this.random.next() & 3;
    let allocate = state.tagePrediction !== actualTaken
      && state.hitBank < this.profile.nHistoryTables;

    if (state.hitBank > 0 && state.pseudoNewAllocation) {
      if (state.longestMatchPrediction === actualTaken) allocate = false;
      if (state.longestMatchPrediction !== state.alternatePrediction) {
        this.useAltPredForNewlyAllocated[0] = signedCounterUpdate(
          this.useAltPredForNewlyAllocated[0]!,
          state.alternatePrediction === actualTaken,
          this.useAltOnNaBits,
        );
      }
    }

    this.handleAllocationAndUsefulnessReset(allocate, actualTaken, state, randomAllocationChoice);
    this.handleTageUpdate(actualTaken, state);
    this.resolvedBranches++;
  }

  reset(): void {
    this.basePrediction.fill(0);
    this.baseHysteresis.fill(1);
    for (const bank of this.taggedTables) {
      for (const entry of bank) {
        entry.tag = 0;
        entry.counter = 0;
        entry.useful = 0;
      }
    }
    this.pathHistory = 0;
    this.useAltPredForNewlyAllocated.fill(0);
    for (let bank = 1; bank <= this.profile.nHistoryTables; bank++) {
      this.folded.indices[bank] = 0;
      this.folded.tag0[bank] = 0;
      this.folded.tag1[bank] = 0;
    }
    this.tCounter = this.profile.initialTCounter;
    this.resolvedBranches = 0;
    this.usefulnessResets = 0;
    this.random.reset(this.randomSeed);
  }

  getDiagnostics(): Readonly<Record<string, unknown>> {
    return {
      profile: this.profile.name,
      instShiftAmt: this.instShiftAmt,
      baseEntries: this.baseEntries,
      baseHysteresisEntries: this.baseHysteresis.length,
      taggedBanks: this.profile.nHistoryTables,
      taggedEntriesPerBank: this.taggedEntriesPerBank,
      historyLengths: [...this.historyLengths],
      tagWidths: this.profile.tagWidths.slice(1),
      pathHistoryBits: this.pathHistoryBits,
      pathHistory: this.pathHistory,
      useAltOnNa: this.useAltPredForNewlyAllocated[0],
      tCounter: this.tCounter,
      resolvedBranches: this.resolvedBranches,
      usefulnessResets: this.usefulnessResets,
      validTaggedEntries: this.taggedTables.reduce((sum, bank, bankIndex) =>
        sum + bank.filter((entry) => entry.tag !== 0 || entry.counter !== 0 || entry.useful !== 0).length, 0),
    };
  }

  snapshotState(): Readonly<Record<string, unknown>> {
    return {
      pathHistory: this.pathHistory,
      folded: cloneFoldState(this.folded),
      useAltOnNa: this.useAltPredForNewlyAllocated[0],
      tCounter: this.tCounter,
      resolvedBranches: this.resolvedBranches,
      usefulnessResets: this.usefulnessResets,
      randomState: this.random.currentState,
      basePrediction: Array.from(this.basePrediction),
      baseHysteresis: Array.from(this.baseHysteresis),
      tagged: this.taggedTables.map((bank) => bank.map((entry) => ({ ...entry }))),
    };
  }

  private calculateHistoryLengths(profile: Gem5TAGEProfile): number[] {
    const result = new Array<number>(profile.nHistoryTables + 1).fill(0);
    result[1] = profile.minHistory;
    result[profile.nHistoryTables] = profile.maxHistory;
    for (let bank = 2; bank <= profile.nHistoryTables; bank++) {
      result[bank] = Math.floor(
        profile.minHistory * Math.pow(
          profile.maxHistory / profile.minHistory,
          (bank - 1) / (profile.nHistoryTables - 1),
        ) + 0.5,
      );
    }
    return result.slice(1);
  }

  private globalIndex(shiftedPc: number, bank: number): number {
    const logSize = this.profile.logTableSizes[bank]!;
    const historyLength = Math.min(this.historyLengths[bank - 1]!, this.pathHistoryBits);
    const pcShift = Math.abs(logSize - bank) + 1;
    const pathFold = this.foldPathHistory(this.pathHistory, historyLength, bank);
    const index = shiftedPc
      ^ (shiftedPc >>> pcShift)
      ^ this.folded.indices[bank]!
      ^ pathFold;
    return index & ((1 << logSize) - 1);
  }

  private globalTag(shiftedPc: number, bank: number): number {
    const tag = shiftedPc
      ^ this.folded.tag0[bank]!
      ^ (this.folded.tag1[bank]! << 1);
    return tag & ((1 << this.profile.tagWidths[bank]!) - 1);
  }

  /** Direct transcription of TAGEBase::F. */
  private foldPathHistory(history: number, size: number, bank: number): number {
    const tableSize = this.profile.logTableSizes[bank]!;
    const shift = bank % tableSize;
    const mask = (1 << tableSize) - 1;
    const limited = history & ((1 << size) - 1);
    const a1 = limited & mask;
    let a2 = limited >>> tableSize;
    a2 = (((a2 << shift) & mask) + (a2 >>> (tableSize - shift))) >>> 0;
    let value = a1 ^ a2;
    value = (((value << shift) & mask) + (value >>> (tableSize - shift))) >>> 0;
    return value;
  }

  private updateFoldedHistories(outcome: boolean, historyBefore: bigint): void {
    const incoming = outcome ? 1 : 0;
    for (let bank = 1; bank <= this.profile.nHistoryTables; bank++) {
      const historyLength = this.historyLengths[bank - 1]!;
      const indexWidth = this.profile.logTableSizes[bank]!;
      const tagWidth = this.profile.tagWidths[bank]!;
      const outgoing = Number((historyBefore >> BigInt(historyLength - 1)) & 1n);
      this.folded.indices[bank] = this.foldValue(
        this.folded.indices[bank]!, incoming, outgoing, historyLength, indexWidth,
      );
      this.folded.tag0[bank] = this.foldValue(
        this.folded.tag0[bank]!, incoming, outgoing, historyLength, tagWidth,
      );
      this.folded.tag1[bank] = this.foldValue(
        this.folded.tag1[bank]!, incoming, outgoing, historyLength, tagWidth - 1,
      );
    }
  }

  private foldValue(previous: number, incoming: number, outgoing: number, originalLength: number, compressedLength: number): number {
    const shifted = (previous << 1) | incoming;
    const outPoint = originalLength % compressedLength;
    const value = shifted ^ (outgoing << outPoint) ^ (shifted >>> compressedLength);
    return value & ((1 << compressedLength) - 1);
  }

  private restoreFolded(state: FoldedState): void {
    for (let bank = 1; bank <= this.profile.nHistoryTables; bank++) {
      this.folded.indices[bank] = state.indices[bank]!;
      this.folded.tag0[bank] = state.tag0[bank]!;
      this.folded.tag1[bank] = state.tag1[bank]!;
    }
  }

  private handleAllocationAndUsefulnessReset(
    allocate: boolean,
    actualTaken: boolean,
    state: Gem5TAGEBranchState,
    randomChoice: number,
  ): void {
    if (allocate) {
      let minimumUseful = 1;
      for (let bank = this.profile.nHistoryTables; bank > state.hitBank; bank--) {
        const entry = this.taggedTables[bank - 1]![state.indices[bank]!]!;
        if (entry.useful < minimumUseful) minimumUseful = entry.useful;
      }

      const randomMask = (1 << (this.profile.nHistoryTables - state.hitBank - 1)) - 1;
      const y = randomChoice & randomMask;
      let startBank = state.hitBank + 1;
      if ((y & 1) !== 0) {
        startBank++;
        if ((y & 2) !== 0) startBank++;
      }
      if (minimumUseful > 0) {
        this.taggedTables[startBank - 1]![state.indices[startBank]!]!.useful = 0;
      }

      let allocated = 0;
      for (let bank = startBank; bank <= this.profile.nHistoryTables; bank++) {
        const entry = this.taggedTables[bank - 1]![state.indices[bank]!]!;
        if (entry.useful !== 0) continue;
        entry.tag = state.tags[bank]!;
        entry.counter = actualTaken ? 0 : -1;
        allocated++;
        if (allocated === this.maxNumAlloc) break;
      }
    }

    this.tCounter++;
    if ((this.tCounter & ((1 << this.logUResetPeriod) - 1)) === 0) {
      for (const bank of this.taggedTables) {
        for (const entry of bank) entry.useful >>>= 1;
      }
      this.usefulnessResets++;
    }
  }

  private handleTageUpdate(actualTaken: boolean, state: Gem5TAGEBranchState): void {
    if (state.hitBank > 0) {
      const providerEntry = this.taggedTables[state.hitBank - 1]![state.hitBankIndex]!;
      providerEntry.counter = signedCounterUpdate(providerEntry.counter, actualTaken, 3);

      if (providerEntry.useful === 0) {
        if (state.alternateBank > 0) {
          const alternateEntry = this.taggedTables[state.alternateBank - 1]![state.alternateBankIndex]!;
          alternateEntry.counter = signedCounterUpdate(alternateEntry.counter, actualTaken, 3);
        } else {
          this.updateBase(state.baseIndex, actualTaken);
        }
      }

      if (state.tagePrediction !== state.alternatePrediction) {
        providerEntry.useful = unsignedCounterUpdate(
          providerEntry.useful,
          state.tagePrediction === actualTaken,
          2,
        );
      }
    } else {
      this.updateBase(state.baseIndex, actualTaken);
    }
  }

  private updateBase(index: number, taken: boolean): void {
    let combined = (this.basePrediction[index]! << 1)
      + this.baseHysteresis[index >>> 2]!;
    if (taken) combined = Math.min(3, combined + 1);
    else combined = Math.max(0, combined - 1);
    this.basePrediction[index] = combined >>> 1;
    this.baseHysteresis[index >>> 2] = combined & 1;
  }
}
