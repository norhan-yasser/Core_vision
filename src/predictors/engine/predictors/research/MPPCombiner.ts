/**
 * Source-faithful TypeScript port of the outer `combine` layer in Jimenez's
 * Submission 53 (`mpp/combine.h`).
 *
 * This module deliberately does not claim to implement TAGE-SC-L or MPP.
 * It accepts their source-defined lookup outputs and owns only the two
 * one-sided Bloom filters, cold-start policy, 24-state linear combiner,
 * adaptive miss-bias tables, and low-confidence in-flight throttle.
 */

const UINT32_MASK = 0xffff_ffff;
const UINT64_MASK = 0xffff_ffff_ffff_ffffn;
const BLOOM_TABLES = 3;
const BLOOM_BITS_PER_TABLE = 1 << 15;
const BLOOM_WORDS = (BLOOM_TABLES * BLOOM_BITS_PER_TABLE) >>> 5;
const MISS_BIAS_COUNT = 1 << 6;
const LOW_CONFIDENCE_SUM_THRESHOLD = 25;
const LOW_CONFIDENCE_IN_FLIGHT_THRESHOLD = 7;

const TUNED_COMBINER_POINTS = [
  [false, false, false, 0, 0.50, -21], [false, false, false, 1, 0.40, -30], [false, false, false, 2, 0.55, -17],
  [false, false, true, 0, 0.46, 0], [false, false, true, 1, 0.70, 35],
  [false, true, false, 0, 0.58, -8], [false, true, false, 1, 0.56, -19], [false, true, false, 2, 0.58, -15],
  [false, true, true, 0, 0.64, 32],
  [true, false, false, 0, 0.58, -33], [true, false, true, 0, 0.52, 6], [true, false, true, 1, 0.54, 29], [true, false, true, 2, 0.52, 12],
  [true, true, false, 0, 0.38, 14], [true, true, false, 1, 0.42, -7],
  [true, true, true, 0, 0.20, 31], [true, true, true, 1, 0.80, 30], [true, true, true, 2, 0.71, 35],
] as const;

export interface MPPCombinerLookupInput {
  readonly dynamicId: string;
  readonly pc: number;
  /** Packed `global_tage_bits` from the author TAGE-SC-L implementation. */
  readonly tageConfidenceWord: number;
  /** `mpp_update::confidence`, i.e. the signed MPP perceptron output yout. */
  readonly mppScore: number;
}

export interface MPPCombinerLookupResult {
  readonly dynamicId: string;
  readonly predictedTaken: boolean;
  readonly mppPrediction: boolean;
  readonly tagePrediction: boolean;
  readonly tageOnlyPrediction: boolean;
  readonly tageConfidenceClass: 0 | 1 | 2;
  readonly lsum: number;
  readonly combinerIndex: number;
  readonly slope: number;
  readonly tunedBias: number;
  readonly baseSum?: number;
  readonly adaptiveBias?: number;
  readonly oneSidedFilter: boolean;
  readonly coldStart: 'unseen-five-taken' | 'only-ever-taken' | 'only-ever-not-taken' | null;
}

export interface MPPCombinerSpeculativeResult {
  /** Bloom-filter state at the author's `spec_update` callback. */
  readonly filtered: boolean;
  /** Global `speculatively_update_tables` value passed to MPP at this callback. */
  readonly speculativeUpdateEnabled: boolean;
  /** Number of qualifying low-confidence branches after this callback. */
  readonly lowConfidenceInFlight: number;
}

export interface MPPCombinerResolutionResult {
  /** Bloom-filter decision immediately before inserting this resolved outcome. */
  readonly filteredAtResolution: boolean;
  /** `do_train` after the resolved outcome is inserted into the two Bloom filters. */
  readonly resolutionTrainingAllowed: boolean;
  /** Global speculative-update gate after resolution-time low-confidence accounting. */
  readonly resolutionSpeculativeUpdateEnabled: boolean;
  readonly lowConfidenceInFlight: number;
  readonly trainingContext: {
    readonly overallPrediction: boolean;
    readonly filtered: boolean;
    readonly speculativeUpdateEnabled: boolean;
    readonly resolutionTrainingAllowed: boolean;
    readonly resolutionSpeculativeUpdateEnabled: boolean;
  };
}

interface PendingCombinerEntry {
  readonly pc: number;
  readonly tageConfidenceWord: number;
  readonly mppScore: number;
  readonly lookup: MPPCombinerLookupResult;
  /** `combine_update::sum`, which remains stale when the one-sided filter skips vote(). */
  readonly sumForUpdate: number;
  lowConfidenceForThrottle: boolean;
  specUpdateResult?: MPPCombinerSpeculativeResult;
}


/** Full mutable state captured after one branch's source `spec_update` callback. */
export interface MPPCombinerRecoverySnapshot {
  readonly everTaken: Uint32Array;
  readonly everNotTaken: Uint32Array;
  readonly missCounters: Uint8Array;
  readonly pending: readonly (readonly [string, PendingCombinerEntry])[];
  readonly globalHistory: bigint;
  readonly lastSum: number;
  readonly lowConfidenceInFlight: number;
  readonly speculativeUpdateEnabled: boolean;
}

function toU64(value: bigint): bigint {
  return value & UINT64_MASK;
}

/** Exact `dan_hash::hash1()` from the supplied author `mpp/hash.h`. */
function authorHash1(input: bigint): bigint {
  let value = toU64(input);
  value ^= value >> 33n;
  value = toU64(value * 0x3212cff2061efb23n);
  value ^= value >> 33n;
  value = toU64(value * 0x76c486e740078a83n);
  value ^= value >> 33n;
  return toU64(value);
}

/** Exact `dan_hash::hash2()` from the supplied author `mpp/hash.h`. */
function authorHash2(input: bigint): bigint {
  let value = toU64(input);
  value ^= value >> 33n;
  value = toU64(value * 0x55497a8558972cbbn);
  value ^= value >> 33n;
  value = toU64(value * 0x3f42f3af0746f5ffn);
  value ^= value >> 33n;
  return toU64(value);
}

/**
 * `bloom_filter::hash()` returns unsigned int in C++, so the 64-bit hash
 * expression is truncated to 32 bits before the modulo operation.
 */
function authorBloomHash32(pc: number, multiplier: number): number {
  const key = BigInt(pc >>> 0);
  return Number(BigInt.asUintN(32, authorHash2(key) * BigInt(multiplier) + authorHash1(key))) >>> 0;
}

class AuthorBloomFilter {
  private readonly words = new Uint32Array(BLOOM_WORDS);

  constructor(private readonly base: number) {}

  private offset(pc: number, table: number): number {
    const hash = authorBloomHash32(pc, this.base + table);
    return table * BLOOM_BITS_PER_TABLE + (hash % BLOOM_BITS_PER_TABLE);
  }

  probe(pc: number): boolean {
    for (let table = 0; table < BLOOM_TABLES; table++) {
      const bit = this.offset(pc, table);
      if (((this.words[bit >>> 5] ?? 0) & (1 << (bit & 31))) === 0) return false;
    }
    return true;
  }

  insert(pc: number): void {
    for (let table = 0; table < BLOOM_TABLES; table++) {
      const bit = this.offset(pc, table);
      const word = bit >>> 5;
      this.words[word] = (this.words[word] ?? 0) | (1 << (bit & 31));
    }
  }

  reset(): void {
    this.words.fill(0);
  }

  restore(words: Uint32Array): void {
    if (!(words instanceof Uint32Array) || words.length !== this.words.length) {
      throw new RangeError('MPP combiner Bloom-filter snapshot has an invalid shape.');
    }
    this.words.set(words);
  }

  get data(): Uint32Array {
    return this.words;
  }
}

function indexOf(tagePrediction: boolean, mppPrediction: boolean, tageOnlyPrediction: boolean, confidence: number): number {
  return Number(tagePrediction) * 12 + Number(mppPrediction) * 6 + Number(tageOnlyPrediction) * 3 + confidence;
}

function makeCombinerTables(): { slopes: Float64Array; biases: Float64Array } {
  const slopes = new Float64Array(24).fill(0.53);
  const biases = new Float64Array(24).fill(-20);
  for (const [tage, mpp, inter, confidence, slope, bias] of TUNED_COMBINER_POINTS) {
    const index = indexOf(tage, mpp, inter, confidence);
    slopes[index] = slope;
    biases[index] = bias;
  }
  return { slopes, biases };
}

export class MPPCombiner {
  private readonly everTaken = new AuthorBloomFilter(47);
  private readonly everNotTaken = new AuthorBloomFilter(75);
  private readonly missCounters = new Uint8Array(24 * MISS_BIAS_COUNT);
  private readonly slopes: Float64Array;
  private readonly biases: Float64Array;
  private readonly pending = new Map<string, PendingCombinerEntry>();
  private globalHistory = 0n;
  /** Mirrors combine::u.sum: filtered lookups retain the previous vote() sum. */
  private lastSum = 0;
  private lowConfidenceInFlight = 0;
  private speculativeUpdateEnabled = true;

  constructor() {
    const tables = makeCombinerTables();
    this.slopes = tables.slopes;
    this.biases = tables.biases;
    for (let state = 0; state < 24; state++) {
      this.missCounters[state * MISS_BIAS_COUNT + MISS_BIAS_COUNT / 2] = 1;
    }
  }

  predict(input: MPPCombinerLookupInput): MPPCombinerLookupResult {
    this.validateInput(input);
    if (this.pending.has(input.dynamicId)) throw new Error(`Duplicate unresolved MPP-TAGE dynamicId: ${input.dynamicId}`);

    const confidenceWord = input.tageConfidenceWord | 0;
    const originalTagePrediction = (confidenceWord & 1) !== 0;
    const tageOnlyPrediction = (confidenceWord & 2) !== 0;
    const lowConfidence = (confidenceWord & 4) !== 0;
    const mediumConfidence = (confidenceWord & 8) !== 0;
    const highConfidence = (confidenceWord & 16) !== 0;
    const tageConfidenceClass: 0 | 1 | 2 = lowConfidence ? 0 : mediumConfidence ? 1 : highConfidence ? 2 : 0;
    const lsum = confidenceWord >> 5;
    const mppScore = input.mppScore | 0;
    const originalMppPrediction = mppScore >= 0;

    const hasTaken = this.everTaken.probe(input.pc);
    const hasNotTaken = this.everNotTaken.probe(input.pc);
    const oneSidedFilter = !(hasTaken && hasNotTaken);

    let tagePrediction = originalTagePrediction;
    let mppPrediction = originalMppPrediction;
    let predictedTaken: boolean;
    let coldStart: MPPCombinerLookupResult['coldStart'] = null;
    let combinerIndex = indexOf(tagePrediction, mppPrediction, tageOnlyPrediction, tageConfidenceClass);
    let baseSum: number | undefined;
    let adaptiveBias: number | undefined;

    if (!hasTaken && !hasNotTaken) {
      let recentTaken = 0;
      for (let bit = 0n; bit < 5n; bit++) if (((this.globalHistory >> bit) & 1n) !== 0n) recentTaken++;
      predictedTaken = recentTaken === 5;
      coldStart = 'unseen-five-taken';
    } else if (!hasTaken) {
      predictedTaken = false;
      coldStart = 'only-ever-not-taken';
    } else if (!hasNotTaken) {
      predictedTaken = true;
      coldStart = 'only-ever-taken';
    } else {
      const slope = this.slopes[combinerIndex] ?? 0.53;
      const tunedBias = this.biases[combinerIndex] ?? -20;
      baseSum = slope * mppScore + (1 - slope) * lsum + tunedBias;
      this.lastSum = baseSum;
      adaptiveBias = this.selectAdaptiveBias(combinerIndex);
      predictedTaken = baseSum + adaptiveBias >= 0;
    }

    // combine.lookup() overwrites both child direction bits for a one-sided
    // branch before saving the branch-update structure.
    if (oneSidedFilter) {
      tagePrediction = predictedTaken;
      mppPrediction = predictedTaken;
      combinerIndex = indexOf(tagePrediction, mppPrediction, tageOnlyPrediction, tageConfidenceClass);
    }

    const result: MPPCombinerLookupResult = Object.freeze({
      dynamicId: input.dynamicId,
      predictedTaken,
      mppPrediction,
      tagePrediction,
      tageOnlyPrediction,
      tageConfidenceClass,
      lsum,
      combinerIndex,
      slope: this.slopes[combinerIndex] ?? 0.53,
      tunedBias: this.biases[combinerIndex] ?? -20,
      ...(baseSum === undefined ? {} : { baseSum }),
      ...(adaptiveBias === undefined ? {} : { adaptiveBias }),
      oneSidedFilter,
      coldStart,
    });

    this.pending.set(input.dynamicId, {
      pc: input.pc >>> 0,
      tageConfidenceWord: confidenceWord,
      mppScore,
      lookup: result,
      // combine_update copies the whole `u` object. If lookup skipped vote()
      // because the Bloom filter was one-sided, u.sum retains the prior vote sum.
      sumForUpdate: this.lastSum,
      lowConfidenceForThrottle: false,
    });
    return result;
  }

  /** Mirrors combine.spec_update(); call it immediately after `predict()`. */
  specUpdate(dynamicId: string): MPPCombinerSpeculativeResult {
    const entry = this.getPending(dynamicId);
    if (entry.specUpdateResult) throw new Error(`MPP-TAGE spec_update already recorded for ${dynamicId}.`);
    const filtered = !(this.everTaken.probe(entry.pc) && this.everNotTaken.probe(entry.pc));
    const speculativeUpdateEnabled = this.speculativeUpdateEnabled;

    // The author's combine.spec_update() re-probes both Bloom filters. A
    // branch may have been predicted while one-sided, then become trainable
    // before this callback as older branches retire. The low-confidence
    // count must therefore be decided here, using the callback-time filter.
    entry.lowConfidenceForThrottle = !filtered
      && Math.abs(entry.sumForUpdate) < LOW_CONFIDENCE_SUM_THRESHOLD;
    if (entry.lowConfidenceForThrottle) {
      this.lowConfidenceInFlight++;
      if (this.lowConfidenceInFlight >= LOW_CONFIDENCE_IN_FLIGHT_THRESHOLD) {
        this.speculativeUpdateEnabled = false;
      }
    }

    const result = Object.freeze({
      filtered,
      speculativeUpdateEnabled,
      lowConfidenceInFlight: this.lowConfidenceInFlight,
    });
    entry.specUpdateResult = result;
    return result;
  }

  /** Discards an unresolved prediction from a parent pipeline squash. This is an engine lifecycle extension; the author combine.h exposes no squash callback. */
  discardPending(dynamicId: string): boolean {
    const entry = this.pending.get(dynamicId);
    if (!entry) return false;
    if (entry.specUpdateResult && !entry.specUpdateResult.filtered && entry.lowConfidenceForThrottle) {
      this.lowConfidenceInFlight = Math.max(0, this.lowConfidenceInFlight - 1);
      if (this.lowConfidenceInFlight < LOW_CONFIDENCE_IN_FLIGHT_THRESHOLD) this.speculativeUpdateEnabled = true;
    }
    return this.pending.delete(dynamicId);
  }

  /** Mirrors combine.update(); the MPP child consumes the returned stage flags. */
  resolve(dynamicId: string, actualTaken: boolean): MPPCombinerResolutionResult {
    const entry = this.getPending(dynamicId);
    const speculative = entry.specUpdateResult;
    // combine::update() restores the shared `u` branch-update object from the
    // retiring dynamic ID before training. That restoration also replaces the
    // shared sum used by subsequent lookups, even while younger entries exist.
    this.lastSum = entry.sumForUpdate;
    if (!speculative) throw new Error(`MPP-TAGE resolution arrived before spec_update for ${dynamicId}.`);

    const filteredAtResolution = !(this.everTaken.probe(entry.pc) && this.everNotTaken.probe(entry.pc));
    // combine::update re-probes the Bloom filters and evaluates the saved
    // combine_update::sum again; this is intentionally not gated by whether
    // spec_update incremented num_lc for this dynamic branch.
    if (!filteredAtResolution && Math.abs(entry.sumForUpdate) < LOW_CONFIDENCE_SUM_THRESHOLD) {
      this.lowConfidenceInFlight--;
      if (this.lowConfidenceInFlight < 0) this.lowConfidenceInFlight = 0;
    }
    if (this.lowConfidenceInFlight < LOW_CONFIDENCE_IN_FLIGHT_THRESHOLD) {
      this.speculativeUpdateEnabled = true;
    }

    this.pending.delete(dynamicId);
    if (actualTaken) this.everTaken.insert(entry.pc);
    else this.everNotTaken.insert(entry.pc);
    const resolutionTrainingAllowed = this.everTaken.probe(entry.pc) && this.everNotTaken.probe(entry.pc);

    if (resolutionTrainingAllowed) this.updateMissCounters(entry, actualTaken);
    this.globalHistory = toU64((this.globalHistory << 1n) | (actualTaken ? 1n : 0n));

    return Object.freeze({
      filteredAtResolution,
      resolutionTrainingAllowed,
      resolutionSpeculativeUpdateEnabled: this.speculativeUpdateEnabled,
      lowConfidenceInFlight: this.lowConfidenceInFlight,
      trainingContext: Object.freeze({
        overallPrediction: entry.lookup.predictedTaken,
        filtered: speculative.filtered,
        speculativeUpdateEnabled: speculative.speculativeUpdateEnabled,
        resolutionTrainingAllowed,
        resolutionSpeculativeUpdateEnabled: this.speculativeUpdateEnabled,
      }),
    });
  }

  reset(): void {
    this.everTaken.reset();
    this.everNotTaken.reset();
    this.missCounters.fill(0);
    for (let state = 0; state < 24; state++) {
      this.missCounters[state * MISS_BIAS_COUNT + MISS_BIAS_COUNT / 2] = 1;
    }
    this.pending.clear();
    this.globalHistory = 0n;
    this.lastSum = 0;
    this.lowConfidenceInFlight = 0;
    this.speculativeUpdateEnabled = true;
  }


  /** Capture Bloom filters, low-confidence gate, shared sum and pending callback records. */
  captureRecoverySnapshot(): MPPCombinerRecoverySnapshot {
    return Object.freeze({
      everTaken: this.everTaken.data.slice(),
      everNotTaken: this.everNotTaken.data.slice(),
      missCounters: this.missCounters.slice(),
      pending: Object.freeze(Array.from(this.pending.entries(), ([id, entry]) => [id, {
        ...entry,
        lookup: entry.lookup,
        ...(entry.specUpdateResult === undefined ? {} : { specUpdateResult: entry.specUpdateResult }),
      }] as const)),
      globalHistory: this.globalHistory,
      lastSum: this.lastSum,
      lowConfidenceInFlight: this.lowConfidenceInFlight,
      speculativeUpdateEnabled: this.speculativeUpdateEnabled,
    });
  }

  /** Restore a branch checkpoint before replaying its already-retired update. */
  restoreRecoverySnapshot(snapshot: MPPCombinerRecoverySnapshot): void {
    if (!snapshot || !(snapshot.everTaken instanceof Uint32Array)
      || !(snapshot.everNotTaken instanceof Uint32Array)
      || !(snapshot.missCounters instanceof Uint8Array)
      || snapshot.missCounters.length !== this.missCounters.length
      || !Array.isArray(snapshot.pending)
      || typeof snapshot.globalHistory !== 'bigint'
      || !Number.isFinite(snapshot.lastSum)
      || !Number.isInteger(snapshot.lowConfidenceInFlight)
      || snapshot.lowConfidenceInFlight < 0
      || typeof snapshot.speculativeUpdateEnabled !== 'boolean') {
      throw new RangeError('MPP combiner recovery snapshot has an invalid shape or field.');
    }
    this.everTaken.restore(snapshot.everTaken);
    this.everNotTaken.restore(snapshot.everNotTaken);
    this.missCounters.set(snapshot.missCounters);
    this.pending.clear();
    for (const [dynamicId, entry] of snapshot.pending) {
      if (typeof dynamicId !== 'string' || dynamicId.length === 0 || !entry || entry.lookup.dynamicId !== dynamicId) {
        throw new TypeError('MPP combiner recovery snapshot contains an invalid pending entry.');
      }
      this.pending.set(dynamicId, { ...entry });
    }
    this.globalHistory = toU64(snapshot.globalHistory);
    this.lastSum = snapshot.lastSum;
    this.lowConfidenceInFlight = snapshot.lowConfidenceInFlight;
    this.speculativeUpdateEnabled = snapshot.speculativeUpdateEnabled;
  }

  get diagnostics(): Readonly<Record<string, unknown>> {
    return Object.freeze({
      pending: this.pending.size,
      lowConfidenceInFlight: this.lowConfidenceInFlight,
      speculativeUpdateEnabled: this.speculativeUpdateEnabled,
      globalHistoryLow32: Number(this.globalHistory & 0xffff_ffffn) >>> 0,
      globalHistoryHex: this.globalHistory.toString(16).padStart(16, '0'),
      missCounters: Array.from(this.missCounters),
      everTakenWords: Array.from(this.everTaken.data),
      everNotTakenWords: Array.from(this.everNotTaken.data),
      stateDigest: this.stateDigest(),
    });
  }

  /** Compact deterministic digest of every mutable combiner state family. */
  stateDigest(): string {
    let hash = 0x811c9dc5;
    const feed = (value: number): void => { hash = Math.imul(hash ^ (value & 0xff), 0x01000193) >>> 0; };
    for (const value of this.missCounters) feed(value);
    for (const value of this.everTaken.data) {
      feed(value); feed(value >>> 8); feed(value >>> 16); feed(value >>> 24);
    }
    for (const value of this.everNotTaken.data) {
      feed(value); feed(value >>> 8); feed(value >>> 16); feed(value >>> 24);
    }
    let history = toU64(this.globalHistory);
    for (let byte = 0; byte < 8; byte++) { feed(Number(history & 0xffn)); history >>= 8n; }
    feed(this.lowConfidenceInFlight);
    feed(Number(this.speculativeUpdateEnabled));
    return hash.toString(16).padStart(8, '0');
  }

  private validateInput(input: MPPCombinerLookupInput): void {
    if (typeof input.dynamicId !== 'string' || input.dynamicId.trim().length === 0) throw new TypeError('MPPCombiner dynamicId must be non-empty.');
    if (!Number.isInteger(input.pc) || input.pc < 0 || input.pc > UINT32_MASK) throw new RangeError('MPPCombiner PC must be an unsigned 32-bit address.');
    if (!Number.isInteger(input.tageConfidenceWord)) throw new TypeError('MPPCombiner TAGE confidence word must be an integer.');
    if (!Number.isInteger(input.mppScore)) throw new TypeError('MPPCombiner MPP score must be an integer.');
  }

  private getPending(dynamicId: string): PendingCombinerEntry {
    const entry = this.pending.get(dynamicId);
    if (!entry) throw new Error(`No pending MPP-TAGE combiner entry for ${dynamicId}.`);
    return entry;
  }

  private selectAdaptiveBias(index: number): number {
    const offset = index * MISS_BIAS_COUNT;
    let best = 0;
    for (let candidate = 1; candidate < MISS_BIAS_COUNT; candidate++) {
      if ((this.missCounters[offset + candidate] ?? 0) < (this.missCounters[offset + best] ?? 0)) best = candidate;
    }
    return best - MISS_BIAS_COUNT / 2;
  }

  private updateMissCounters(entry: PendingCombinerEntry, actualTaken: boolean): void {
    const lookup = entry.lookup;
    const index = indexOf(lookup.tagePrediction, lookup.mppPrediction, lookup.tageOnlyPrediction, lookup.tageConfidenceClass);
    const slope = this.slopes[index] ?? 0.53;
    const tunedBias = this.biases[index] ?? -20;
    const lsum = entry.tageConfidenceWord >> 5;
    const sum = slope * entry.mppScore + (1 - slope) * lsum + tunedBias;
    const offset = index * MISS_BIAS_COUNT;
    let halve = false;
    for (let candidate = 0; candidate < MISS_BIAS_COUNT; candidate++) {
      const candidateBias = candidate - MISS_BIAS_COUNT / 2;
      const candidatePrediction = sum + candidateBias >= 0;
      if (candidatePrediction !== actualTaken) {
        const next = (this.missCounters[offset + candidate] ?? 0) + 1;
        this.missCounters[offset + candidate] = next;
        if (next === 7) halve = true;
      }
    }
    if (halve) {
      for (let candidate = 0; candidate < MISS_BIAS_COUNT; candidate++) {
        const slot = offset + candidate;
        this.missCounters[slot] = Math.floor((this.missCounters[slot] ?? 0) / 2);
      }
    }
  }
}
