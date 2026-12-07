/**
 * Submission 53 64-KiB TAGE table initialization and provider/alternate lookup.
 *
 * This increment intentionally covers the source `getbim()` + `Tagepred()`
 * decision path only. Counter training, allocation/replacement, usefulness
 * aging, prediction checkpoints, SC, loop and IMLI training are separate gates.
 */
import {
  CBP2016_TAGE_SCL_64KB,
  CBP2016_TAGESCL64KB_GEOMETRY,
  CBP2016TAGESCL64KBHistory,
  type CBP2016TAGESCL64KBHistorySnapshot,
} from './CBP2016TAGESCL64KB.js';

const NHIST = CBP2016_TAGE_SCL_64KB.historyBanks;
const BORN = CBP2016_TAGE_SCL_64KB.bornBank;
const LOG_G = CBP2016_TAGE_SCL_64KB.logTaggedTableEntries;
const BIMODAL_SIZE = 1 << CBP2016_TAGE_SCL_64KB.bimodalLogEntries;
const BIMODAL_HYSTERESIS_SIZE = BIMODAL_SIZE >>> 2;
const LOW_PHYSICAL_SIZE = CBP2016_TAGE_SCL_64KB.lowBankCount << LOG_G;
const HIGH_PHYSICAL_SIZE = CBP2016_TAGE_SCL_64KB.highBankCount << LOG_G;
const CWIDTH = 3;
const ALT_WIDTH = 5;

export interface CBP2016TAGESCL64KBTageLookupResult {
  readonly pc: number;
  readonly bimodalIndex: number;
  readonly bimodalValue: number;
  readonly bimodalPrediction: boolean;
  readonly hitBank: number;
  readonly alternateBank: number;
  readonly providerCounter: number | null;
  readonly alternateCounter: number | null;
  readonly longestMatchPrediction: boolean;
  readonly alternatePrediction: boolean;
  readonly tagePrediction: boolean;
  readonly alternateConfidence: boolean;
  readonly highConfidence: boolean;
  readonly mediumConfidence: boolean;
  readonly lowConfidence: boolean;
  readonly useAltOnNaIndex: number;
  readonly useAltOnNaCounter: number;
  readonly useAlternateOnNewAllocation: boolean;
  readonly taggedIndexes: readonly number[];
  readonly tags: readonly number[];
}

export interface CBP2016TAGESCL64KBTageStateSnapshot {
  readonly bimodalPredictions: Int8Array;
  readonly bimodalHysteresis: Uint8Array;
  readonly lowCounters: Int8Array;
  readonly lowTags: Uint16Array;
  readonly lowUseful: Uint8Array;
  readonly highCounters: Int8Array;
  readonly highTags: Uint16Array;
  readonly highUseful: Uint8Array;
  readonly useAltOnNa: Int8Array;
  readonly tick: number;
  readonly seed: bigint;
}

export interface CBP2016TAGESCL64KBActiveRandomHistory {
  /** Active path history at resolution time, not necessarily prediction time. */
  readonly pathHistory: bigint;
  /** Source `active_hist.ptghist`, interpreted as a signed 32-bit integer. */
  readonly historyCursor: number;
}

export interface CBP2016TAGESCL64KBTageUpdateResult {
  readonly allocationWasInitiallyRequested: boolean;
  readonly allocationWasAttempted: boolean;
  readonly allocatedBanks: readonly number[];
  readonly penalty: number;
  readonly allocatedEntries: number;
  readonly usefulnessAged: boolean;
  readonly randomCalls: number;
  readonly tickBefore: number;
  readonly tickAfter: number;
  readonly seedAfter: bigint;
}

/**
 * Source layout: gtable[1..12] alias one 10 x 1024 physical array;
 * gtable[13..36] alias one 20 x 1024 physical array. Logical bank indexes
 * include the source's shared-bank interleave offset.
 */
export class CBP2016TAGESCL64KBTageLookup {
  readonly history: CBP2016TAGESCL64KBHistory;
  private readonly bimodalPredictions = new Int8Array(BIMODAL_SIZE);
  private readonly bimodalHysteresis = new Uint8Array(BIMODAL_HYSTERESIS_SIZE).fill(1);
  private readonly lowCounters = new Int8Array(LOW_PHYSICAL_SIZE);
  private readonly lowTags = new Uint16Array(LOW_PHYSICAL_SIZE);
  private readonly lowUseful = new Uint8Array(LOW_PHYSICAL_SIZE);
  private readonly highCounters = new Int8Array(HIGH_PHYSICAL_SIZE);
  private readonly highTags = new Uint16Array(HIGH_PHYSICAL_SIZE);
  private readonly highUseful = new Uint8Array(HIGH_PHYSICAL_SIZE);
  private readonly useAltOnNa = new Int8Array(16);
  private tick = 0;
  private seed = 0n;
  private pendingPredictions = new Set<object>();

  constructor(history = new CBP2016TAGESCL64KBHistory()) {
    this.history = history;
  }

  private readTag(bank: number, physicalIndex: number): number {
    return bank < BORN ? (this.lowTags[physicalIndex] ?? 0) : (this.highTags[physicalIndex] ?? 0);
  }

  private readCounter(bank: number, physicalIndex: number): number {
    return bank < BORN ? (this.lowCounters[physicalIndex] ?? 0) : (this.highCounters[physicalIndex] ?? 0);
  }

  /** Exact source `getbim()` behavior, including its confidence outputs. */
  private getBimodal(index: number): {
    value: number;
    prediction: boolean;
    highConfidence: boolean;
    lowConfidence: boolean;
  } {
    const value = ((this.bimodalPredictions[index] ?? 0) << 1)
      + (this.bimodalHysteresis[index >>> 2] ?? 0);
    const highConfidence = value === 0 || value === 3;
    return {
      value,
      prediction: (this.bimodalPredictions[index] ?? 0) > 0,
      highConfidence,
      lowConfidence: !highConfidence,
    };
  }

  predict(pc: number, historySnapshot?: CBP2016TAGESCL64KBHistorySnapshot): CBP2016TAGESCL64KBTageLookupResult {
    if (!Number.isInteger(pc) || pc < 0 || pc > 0xffff_ffff) {
      throw new RangeError('PC must be an unsigned 32-bit address.');
    }
    const address = pc >>> 0;
    const indices = this.history.computeIndices(address, historySnapshot);
    const bi = indices.bimodalIndex;
    const bimodal = this.getBimodal(bi);

    let hitBank = 0;
    let alternateBank = 0;
    let longestMatchPrediction = bimodal.prediction;
    let alternatePrediction = bimodal.prediction;
    let alternateConfidence = bimodal.highConfidence;
    let tagePrediction = bimodal.prediction;
    let highConfidence = bimodal.highConfidence;
    let mediumConfidence = false;
    let lowConfidence = bimodal.lowConfidence;
    let providerCounter: number | null = null;
    let alternateCounter: number | null = null;

    // `Tagepred()` searches the longest matching logical bank first.
    for (let bank = NHIST; bank > 0; bank -= 1) {
      if (!CBP2016_TAGESCL64KB_GEOMETRY.noSkip[bank]) continue;
      const physicalIndex = indices.taggedIndexes[bank] ?? 0;
      if (this.readTag(bank, physicalIndex) === (indices.tags[bank] ?? 0)) {
        hitBank = bank;
        break;
      }
    }

    // Then find the nearest shorter-history matching bank.
    for (let bank = hitBank - 1; bank > 0; bank -= 1) {
      if (!CBP2016_TAGESCL64KB_GEOMETRY.noSkip[bank]) continue;
      const physicalIndex = indices.taggedIndexes[bank] ?? 0;
      if (this.readTag(bank, physicalIndex) === (indices.tags[bank] ?? 0)) {
        alternateBank = bank;
        break;
      }
    }

    if (hitBank > 0) {
      const providerIndex = indices.taggedIndexes[hitBank] ?? 0;
      providerCounter = this.readCounter(hitBank, providerIndex);
      longestMatchPrediction = providerCounter >= 0;

      if (alternateBank > 0) {
        const alternateIndex = indices.taggedIndexes[alternateBank] ?? 0;
        alternateCounter = this.readCounter(alternateBank, alternateIndex);
        alternatePrediction = alternateCounter >= 0;
        alternateConfidence = Math.abs(2 * alternateCounter + 1) > 1;
      } else {
        alternatePrediction = bimodal.prediction;
        alternateConfidence = bimodal.highConfidence;
        // In the author source getbim() is called here and resets the
        // TAGE confidence flags to the bimodal confidence before provider
        // confidence is recomputed below.
        highConfidence = bimodal.highConfidence;
        lowConfidence = bimodal.lowConfidence;
        mediumConfidence = false;
      }

      const useAltOnNaIndex = (Math.trunc((hitBank - 1) / 8) * 2 + Number(alternateConfidence)) % 15;
      const useAltOnNaCounter = this.useAltOnNa[useAltOnNaIndex] ?? 0;
      const useAlternateOnNewAllocation = useAltOnNaCounter >= 0;
      tagePrediction = (!useAlternateOnNewAllocation || Math.abs(2 * providerCounter + 1) > 1)
        ? longestMatchPrediction
        : alternatePrediction;

      const providerConfidence = Math.abs(2 * providerCounter + 1);
      highConfidence = providerConfidence >= 7;
      lowConfidence = providerConfidence === 1;
      mediumConfidence = providerConfidence === 5;

      const result = Object.freeze({
        pc: address,
        bimodalIndex: bi,
        bimodalValue: bimodal.value,
        bimodalPrediction: bimodal.prediction,
        hitBank,
        alternateBank,
        providerCounter,
        alternateCounter,
        longestMatchPrediction,
        alternatePrediction,
        tagePrediction,
        alternateConfidence,
        highConfidence,
        mediumConfidence,
        lowConfidence,
        useAltOnNaIndex,
        useAltOnNaCounter,
        useAlternateOnNewAllocation,
        taggedIndexes: Object.freeze([...indices.taggedIndexes]),
        tags: Object.freeze([...indices.tags]),
      });
      this.pendingPredictions.add(result);
      return result;
    }

    // No tagged provider: source keeps the bimodal outputs and uses entry 0's
    // use_alt_on_na slot as the computed diagnostic index.
    const useAltOnNaIndex = Number(alternateConfidence);
    const result = Object.freeze({
      pc: address,
      bimodalIndex: bi,
      bimodalValue: bimodal.value,
      bimodalPrediction: bimodal.prediction,
      hitBank,
      alternateBank,
      providerCounter,
      alternateCounter,
      longestMatchPrediction,
      alternatePrediction,
      tagePrediction,
      alternateConfidence,
      highConfidence,
      mediumConfidence,
      lowConfidence,
      useAltOnNaIndex,
      useAltOnNaCounter: this.useAltOnNa[useAltOnNaIndex] ?? 0,
      useAlternateOnNewAllocation: (this.useAltOnNa[useAltOnNaIndex] ?? 0) >= 0,
      taggedIndexes: Object.freeze([...indices.taggedIndexes]),
      tags: Object.freeze([...indices.tags]),
    });
    this.pendingPredictions.add(result);
    return result;
  }

  /**
   * Apply the exact Submission 53 TAGE update section to a prediction token.
   * The caller supplies the full predictor's direction because allocation is
   * throttled using the overall TAGE-SC-L / MPP prediction, not TAGE alone.
   * `activeRandomHistory` is the active history at resolution time, matching
   * the source MYRANDOM() dependency. The default represents a cold history.
   */
  /**
   * The shared Submission 53 MYRANDOM() stream. Loop-table allocation and
   * TAGE allocation consume this same seed in source callback order.
   */
  nextRandom(activeRandomHistory: CBP2016TAGESCL64KBActiveRandomHistory): number {
    if (typeof activeRandomHistory.pathHistory !== 'bigint'
      || !Number.isInteger(activeRandomHistory.historyCursor)) {
      throw new TypeError('Active random history must contain a bigint path and an integer history cursor.');
    }
    this.seed = BigInt.asUintN(64, this.seed + 1n);
    this.seed = BigInt.asUintN(64, this.seed ^ BigInt.asUintN(64, activeRandomHistory.pathHistory));
    this.seed = BigInt.asUintN(64, (this.seed >> 21n) + (this.seed << 11n));
    const cursor = BigInt.asIntN(32, BigInt(activeRandomHistory.historyCursor));
    this.seed = BigInt.asUintN(64, this.seed ^ BigInt.asUintN(64, cursor));
    this.seed = BigInt.asUintN(64, (this.seed >> 10n) + (this.seed << 22n));
    return Number(this.seed & 0xffff_ffffn);
  }

  discard(prediction: CBP2016TAGESCL64KBTageLookupResult): boolean {
    return this.pendingPredictions.delete(prediction);
  }

  train(
    prediction: CBP2016TAGESCL64KBTageLookupResult,
    actualTaken: boolean,
    overallPrediction: boolean,
    activeRandomHistory: CBP2016TAGESCL64KBActiveRandomHistory = {
      pathHistory: 0n,
      historyCursor: 0,
    },
  ): CBP2016TAGESCL64KBTageUpdateResult {
    if (!prediction || typeof prediction !== 'object' || !this.pendingPredictions.has(prediction)) {
      throw new Error('TAGE update requires an unused prediction token from this instance.');
    }
    if (typeof actualTaken !== 'boolean' || typeof overallPrediction !== 'boolean') {
      throw new TypeError('TAGE update directions must be booleans.');
    }
    if (typeof activeRandomHistory.pathHistory !== 'bigint'
      || !Number.isInteger(activeRandomHistory.historyCursor)) {
      throw new TypeError('Active random history must contain a bigint path and an integer history cursor.');
    }
    this.pendingPredictions.delete(prediction);

    const tickBefore = this.tick;
    let randomCalls = 0;
    const random = (): number => {
      randomCalls += 1;
      return this.nextRandom(activeRandomHistory);
    };

    const readCounter = (bank: number): number => {
      const physicalIndex = prediction.taggedIndexes[bank] ?? 0;
      return bank < BORN
        ? (this.lowCounters[physicalIndex] ?? 0)
        : (this.highCounters[physicalIndex] ?? 0);
    };
    const writeCounter = (bank: number, value: number): void => {
      const physicalIndex = prediction.taggedIndexes[bank] ?? 0;
      if (bank < BORN) this.lowCounters[physicalIndex] = value;
      else this.highCounters[physicalIndex] = value;
    };
    const readUseful = (bank: number): number => {
      const physicalIndex = prediction.taggedIndexes[bank] ?? 0;
      return bank < BORN
        ? (this.lowUseful[physicalIndex] ?? 0)
        : (this.highUseful[physicalIndex] ?? 0);
    };
    const writeUseful = (bank: number, value: number): void => {
      const physicalIndex = prediction.taggedIndexes[bank] ?? 0;
      if (bank < BORN) this.lowUseful[physicalIndex] = value;
      else this.highUseful[physicalIndex] = value;
    };
    const writeTag = (bank: number, value: number): void => {
      const physicalIndex = prediction.taggedIndexes[bank] ?? 0;
      if (bank < BORN) this.lowTags[physicalIndex] = value;
      else this.highTags[physicalIndex] = value;
    };
    const updateCounter = (bank: number, taken: boolean): void => {
      const current = readCounter(bank);
      const minimum = -(1 << (CWIDTH - 1));
      const maximum = (1 << (CWIDTH - 1)) - 1;
      writeCounter(bank, taken ? Math.min(maximum, current + 1) : Math.max(minimum, current - 1));
    };
    const updateBimodal = (taken: boolean): void => {
      let inter = prediction.bimodalValue;
      if (taken) inter = Math.min(3, inter + 1);
      else inter = Math.max(0, inter - 1);
      this.bimodalPredictions[prediction.bimodalIndex] = inter >> 1;
      this.bimodalHysteresis[prediction.bimodalIndex >>> 2] = inter & 1;
    };

    // TAGE UPDATE: ALLOC and pseudo-new allocation protection.
    let allocate = prediction.tagePrediction !== actualTaken && prediction.hitBank < NHIST;
    const allocationWasInitiallyRequested = allocate;
    if (prediction.hitBank > 0) {
      const pseudoNewAllocation = Math.abs(2 * readCounter(prediction.hitBank) + 1) <= 1;
      if (pseudoNewAllocation) {
        if (prediction.longestMatchPrediction === actualTaken) allocate = false;
        if (prediction.longestMatchPrediction !== prediction.alternatePrediction) {
          const current = this.useAltOnNa[prediction.useAltOnNaIndex] ?? 0;
          const minimum = -(1 << (ALT_WIDTH - 1));
          const maximum = (1 << (ALT_WIDTH - 1)) - 1;
          this.useAltOnNa[prediction.useAltOnNaIndex] = prediction.alternatePrediction === actualTaken
            ? Math.min(maximum, current + 1)
            : Math.max(minimum, current - 1);
        }
      }
    }

    if (overallPrediction === actualTaken && (random() & 31) !== 0) allocate = false;
    const allocationWasAttempted = allocate;
    const allocatedBanks: number[] = [];
    let penalty = 0;
    let allocatedEntries = 0;
    let usefulnessAged = false;

    if (allocate) {
      let remaining = 1; // NNN = 1; the author loop may allocate NNN + 1 entries.
      let allocationStride = 1;
      if ((random() & 127) < 32) allocationStride = 2;
      const dep = ((((prediction.hitBank - 1 + 2 * allocationStride) & 0x0ffe)) ^ (random() & 1));

      for (let i = dep; i < NHIST; i += 2) {
        let bank = i + 1;
        let done = false;
        if (CBP2016_TAGESCL64KB_GEOMETRY.noSkip[bank]) {
          if (readUseful(bank) === 0) {
            if (Math.abs(2 * readCounter(bank) + 1) <= 3) {
              writeTag(bank, prediction.tags[bank] ?? 0);
              writeCounter(bank, actualTaken ? 0 : -1);
              allocatedBanks.push(bank);
              allocatedEntries += 1;
              if (remaining <= 0) break;
              i += 2;
              done = true;
              remaining -= 1;
            } else {
              const current = readCounter(bank);
              writeCounter(bank, current > 0 ? current - 1 : current + 1);
            }
          } else {
            penalty += 1;
          }
        }

        if (!done) {
          bank = (i ^ 1) + 1;
          if (CBP2016_TAGESCL64KB_GEOMETRY.noSkip[bank]) {
            if (readUseful(bank) === 0) {
              if (Math.abs(2 * readCounter(bank) + 1) <= 3) {
                writeTag(bank, prediction.tags[bank] ?? 0);
                writeCounter(bank, actualTaken ? 0 : -1);
                allocatedBanks.push(bank);
                allocatedEntries += 1;
                if (remaining <= 0) break;
                i += 2;
                remaining -= 1;
              } else {
                const current = readCounter(bank);
                writeCounter(bank, current > 0 ? current - 1 : current + 1);
              }
            } else {
              penalty += 1;
            }
          }
        }
      }

      this.tick += penalty - 2 * allocatedEntries;
      if (this.tick < 0) this.tick = 0;
      if (this.tick >= 1024) {
        this.lowUseful.fill(0);
        this.highUseful.fill(0);
        this.tick = 0;
        usefulnessAged = true;
      }
    }

    // Update predictions, with the source's weak-provider protection.
    if (prediction.hitBank > 0) {
      if (Math.abs(2 * readCounter(prediction.hitBank) + 1) === 1
        && prediction.longestMatchPrediction !== actualTaken) {
        if (prediction.alternateBank > 0) updateCounter(prediction.alternateBank, actualTaken);
        else updateBimodal(actualTaken);
      }

      updateCounter(prediction.hitBank, actualTaken);
      if (Math.abs(2 * readCounter(prediction.hitBank) + 1) === 1) {
        writeUseful(prediction.hitBank, 0);
      }

      if (prediction.alternatePrediction === actualTaken && prediction.alternateBank > 0
        && Math.abs(2 * readCounter(prediction.alternateBank) + 1) === 7
        && readUseful(prediction.hitBank) === 1
        && prediction.longestMatchPrediction === actualTaken) {
        writeUseful(prediction.hitBank, 0);
      }
    } else {
      updateBimodal(actualTaken);
    }

    if (prediction.longestMatchPrediction !== prediction.alternatePrediction
      && prediction.longestMatchPrediction === actualTaken
      && prediction.hitBank > 0) {
      if (readUseful(prediction.hitBank) < 1) writeUseful(prediction.hitBank, 1);
    }

    return Object.freeze({
      allocationWasInitiallyRequested,
      allocationWasAttempted,
      allocatedBanks: Object.freeze(allocatedBanks),
      penalty,
      allocatedEntries,
      usefulnessAged,
      randomCalls,
      tickBefore,
      tickAfter: this.tick,
      seedAfter: this.seed,
    });
  }

  /**
   * Restore the TAGE table state captured by snapshot(). This restores only
   * this layer's tables/RNG/TICK, not the separate global-history machinery.
   */
  restore(snapshot: CBP2016TAGESCL64KBTageStateSnapshot): void {
    if (!(snapshot.bimodalPredictions instanceof Int8Array) || snapshot.bimodalPredictions.length !== BIMODAL_SIZE
      || !(snapshot.bimodalHysteresis instanceof Uint8Array) || snapshot.bimodalHysteresis.length !== BIMODAL_HYSTERESIS_SIZE
      || !(snapshot.lowCounters instanceof Int8Array) || snapshot.lowCounters.length !== LOW_PHYSICAL_SIZE
      || !(snapshot.lowTags instanceof Uint16Array) || snapshot.lowTags.length !== LOW_PHYSICAL_SIZE
      || !(snapshot.lowUseful instanceof Uint8Array) || snapshot.lowUseful.length !== LOW_PHYSICAL_SIZE
      || !(snapshot.highCounters instanceof Int8Array) || snapshot.highCounters.length !== HIGH_PHYSICAL_SIZE
      || !(snapshot.highTags instanceof Uint16Array) || snapshot.highTags.length !== HIGH_PHYSICAL_SIZE
      || !(snapshot.highUseful instanceof Uint8Array) || snapshot.highUseful.length !== HIGH_PHYSICAL_SIZE
      || !(snapshot.useAltOnNa instanceof Int8Array) || snapshot.useAltOnNa.length !== 16) {
      throw new RangeError('TAGE snapshot contains an invalid table array or array length.');
    }
    if (!Number.isInteger(snapshot.tick) || snapshot.tick < 0 || snapshot.tick >= 1024) {
      throw new RangeError('TAGE snapshot TICK must be an integer in [0, 1023].');
    }
    if (typeof snapshot.seed !== 'bigint' || snapshot.seed < 0n || snapshot.seed > 0xffff_ffff_ffff_ffffn) {
      throw new RangeError('TAGE snapshot seed must be an unsigned 64-bit bigint.');
    }
    const inRange = (values: ArrayLike<number>, minimum: number, maximum: number): boolean => {
      for (let index = 0; index < values.length; index += 1) {
        const value = values[index] ?? 0;
        if (value < minimum || value > maximum) return false;
      }
      return true;
    };
    if (!inRange(snapshot.bimodalPredictions, 0, 1)
      || !inRange(snapshot.bimodalHysteresis, 0, 1)
      || !inRange(snapshot.lowCounters, -4, 3)
      || !inRange(snapshot.highCounters, -4, 3)
      || !inRange(snapshot.lowTags, 0, 0x0fff)
      || !inRange(snapshot.highTags, 0, 0x0fff)
      || !inRange(snapshot.lowUseful, 0, 1)
      || !inRange(snapshot.highUseful, 0, 1)
      || !inRange(snapshot.useAltOnNa, -16, 15)) {
      throw new RangeError('TAGE snapshot contains a value outside the author table field width.');
    }
    this.bimodalPredictions.set(snapshot.bimodalPredictions);
    this.bimodalHysteresis.set(snapshot.bimodalHysteresis);
    this.lowCounters.set(snapshot.lowCounters);
    this.lowTags.set(snapshot.lowTags);
    this.lowUseful.set(snapshot.lowUseful);
    this.highCounters.set(snapshot.highCounters);
    this.highTags.set(snapshot.highTags);
    this.highUseful.set(snapshot.highUseful);
    this.useAltOnNa.set(snapshot.useAltOnNa);
    this.tick = snapshot.tick;
    this.seed = snapshot.seed;
    this.pendingPredictions.clear();
  }

  /** Restore prediction tokens retained by a parent lifecycle checkpoint. */
  restorePendingTokens(tokens: readonly object[]): void {
    this.pendingPredictions.clear();
    for (const token of tokens) this.pendingPredictions.add(token);
  }

  /** Test/diagnostic copy of all table families touched by this lookup layer. */
  snapshot(): CBP2016TAGESCL64KBTageStateSnapshot {
    return Object.freeze({
      bimodalPredictions: this.bimodalPredictions.slice(),
      bimodalHysteresis: this.bimodalHysteresis.slice(),
      lowCounters: this.lowCounters.slice(),
      lowTags: this.lowTags.slice(),
      lowUseful: this.lowUseful.slice(),
      highCounters: this.highCounters.slice(),
      highTags: this.highTags.slice(),
      highUseful: this.highUseful.slice(),
      useAltOnNa: this.useAltOnNa.slice(),
      tick: this.tick,
      seed: this.seed,
    });
  }
}
