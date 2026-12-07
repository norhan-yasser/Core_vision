/**
 * Loop-trip predictor shared by L-TAGE variants.
 *
 * The direction-aware mode models the configurable 8-entry / four-way
 * TAGE-SC-L 8KB loop table (10-bit tags, 10-bit iteration counters, 4-bit confidence and
 * age, and a direction bit). The ordinary mode remains the generic loop
 * predictor used by other project variants.
 */
import { hash32, pcWordAddress } from '../../../utils/BitUtils.js';

interface LoopEntry {
  tag: number;
  tripCount: number;
  currentCount: number;
  confidence: number;
  age: number;
  valid: boolean;
  direction: boolean;
}

interface LoopIdentity {
  readonly set: number;
  readonly tag: number;
  readonly candidateIndices: readonly number[];
}

export interface LoopToken {
  readonly set: number;
  readonly way: number;
  readonly tag: number;
  readonly expected: number;
  readonly currentCount: number;
  readonly confidence: number;
  readonly age: number;
  readonly prediction: boolean;
  /** False when an entry exists but has not reached the TAGE-SC-L trust threshold. */
  readonly predictionValid: boolean;
  readonly direction?: boolean;
}

export interface LoopTripOptions {
  readonly entries?: number;
  readonly associativity?: number;
  readonly tagBits?: number;
  readonly iterationBits?: number;
  readonly confidenceBits?: number;
  readonly ageBits?: number;
  readonly useDirectionBit?: boolean;
  readonly restrictAllocation?: boolean;
  readonly initialIterations?: number;
  readonly initialAge?: number;
  readonly optionalAgeReset?: boolean;
  readonly withLoopBits?: number;
  readonly randomSeed?: number;
}

export interface LoopTripUpdateOptions {
  /** Permit a new entry allocation on this resolution (TAGE-SC-L ALLOC). */
  readonly allocate?: boolean;
  /** The TAGE-SC-L prediction used for the loop-entry aging heuristic. */
  readonly tagePrediction?: boolean;
  /** Final prediction after TAGE, loop and statistical-corrector selection. */
  readonly finalPrediction?: boolean;
}

export class LoopTripPredictor {
  private readonly entries: LoopEntry[];
  private readonly entryCount: number;
  private readonly associativity: number;
  private readonly setCount: number;
  private readonly tagMask: number;
  private readonly maxIterations: number;
  private readonly maxConfidence: number;
  private readonly maxAge: number;
  private readonly minimumConfidence: number;
  private readonly useDirectionBit: boolean;
  private readonly restrictAllocation: boolean;
  private readonly initialIterations: number;
  private readonly initialAge: number;
  private readonly optionalAgeReset: boolean;
  private readonly withLoopBits: number;
  private loopUseCounter = -1;
  private randomState: number;
  private readonly initialRandomState: number;
  private updateClock = 0;
  private allocationAttempts = 0;
  private allocationSuccesses = 0;
  private readonly untrackedIterations = new Map<number, number>();
  private readonly warmup = new Map<number, { direction: boolean; count: number }>();

  constructor(size = 256, minimumConfidence = 3, options: LoopTripOptions = {}) {
    this.entryCount = options.entries ?? size;
    this.associativity = options.associativity ?? 4;
    if (!Number.isInteger(this.entryCount) || this.entryCount < 4) throw new RangeError('Loop table entries must be >= 4.');
    if (!Number.isInteger(this.associativity) || this.associativity < 1 || this.associativity > this.entryCount || this.entryCount % this.associativity !== 0) {
      throw new RangeError('Loop table associativity must divide the total entry count.');
    }
    this.useDirectionBit = options.useDirectionBit ?? false;
    if (this.useDirectionBit && (this.associativity !== 4 || (this.entryCount & (this.entryCount - 1)) !== 0)) {
      throw new RangeError('The direction-aware TAGE-SC-L loop table requires a power-of-two size and four ways.');
    }
    this.restrictAllocation = options.restrictAllocation ?? false;
    this.initialIterations = options.initialIterations ?? 1;
    this.optionalAgeReset = options.optionalAgeReset ?? true;
    this.withLoopBits = options.withLoopBits ?? 7;
    this.initialRandomState = (options.randomSeed ?? 0x6d2b79f5) >>> 0 || 0x6d2b79f5;
    this.randomState = this.initialRandomState;
    this.setCount = this.entryCount / this.associativity;
    this.tagMask = (1 << (options.tagBits ?? 14)) - 1;
    this.maxIterations = (1 << (options.iterationBits ?? 14)) - 1;
    this.maxConfidence = (1 << (options.confidenceBits ?? 2)) - 1;
    this.maxAge = (1 << (options.ageBits ?? 8)) - 1;
    this.initialAge = options.initialAge ?? this.maxAge;
    this.minimumConfidence = Math.min(this.maxConfidence, Math.max(1, minimumConfidence));
    if (!Number.isInteger(this.initialIterations) || this.initialIterations < 0 || this.initialIterations > this.maxIterations) throw new RangeError('Initial loop iteration count is outside the configured range.');
    if (!Number.isInteger(this.initialAge) || this.initialAge < 0 || this.initialAge > this.maxAge) throw new RangeError('Initial loop age is outside the configured range.');
    this.entries = Array.from({ length: this.entryCount }, () => this.emptyEntry());
  }

  predict(pc: number): LoopToken | undefined {
    const identity = this.identity(pc);
    const way = this.findWay(identity);
    if (way < 0) return undefined;
    const entry = this.entries[this.entryIndex(identity, way)]!;
    const predictionValid = this.useDirectionBit
      ? entry.confidence === this.maxConfidence || entry.confidence * entry.tripCount > 128
      : entry.tripCount > 0 && entry.confidence >= this.minimumConfidence;

    // TAGE-SC-L retains a matching but not-yet-trusted entry in BranchInfo:
    // it must keep learning trip count even while the loop prediction cannot
    // override TAGE. The generic loop predictor keeps its historic API and
    // returns undefined until the entry is trusted.
    if (!this.useDirectionBit && !predictionValid) return undefined;

    const predictsExit = this.useDirectionBit
      ? entry.currentCount + 1 === entry.tripCount
      : entry.currentCount >= entry.tripCount;
    return {
      set: identity.set,
      way,
      tag: identity.tag,
      expected: entry.tripCount,
      currentCount: entry.currentCount,
      confidence: entry.confidence,
      age: entry.age,
      prediction: this.useDirectionBit
        ? (predictsExit ? !entry.direction : entry.direction)
        : !predictsExit,
      predictionValid,
      ...(this.useDirectionBit ? { direction: entry.direction } : {}),
    };
  }

  update(pc: number, actual: boolean, token?: LoopToken, options: LoopTripUpdateOptions = {}): void {
    const identity = this.identity(pc);
    if (this.useDirectionBit) {
      this.updateDirectionAware(pc, identity, actual, token, options);
      return;
    }

    let way = token && token.set === identity.set && token.tag === identity.tag ? token.way : this.findWay(identity);
    if (way < 0) {
      const pcKey = pc >>> 0;
      if (actual) {
        const count = Math.min(this.maxIterations, (this.untrackedIterations.get(pcKey) ?? 0) + 1);
        this.untrackedIterations.delete(pcKey);
        this.untrackedIterations.set(pcKey, count);
        while (this.untrackedIterations.size > this.entryCount * 4) {
          const oldest = this.untrackedIterations.keys().next().value as number | undefined;
          if (oldest === undefined) break;
          this.untrackedIterations.delete(oldest);
        }
        return;
      }
      const warmupCount = this.untrackedIterations.get(pcKey) ?? 0;
      if (warmupCount === 0) return;
      this.untrackedIterations.delete(pcKey);
      way = this.allocateWay(identity);
      const fresh = this.entries[this.entryIndex(identity, way)]!;
      Object.assign(fresh, { ...this.emptyEntry(), tag: identity.tag, valid: true, tripCount: warmupCount, currentCount: 0, confidence: 0, age: this.maxAge });
      return;
    }

    const entry = this.entries[this.entryIndex(identity, way)]!;
    if (!entry.valid || entry.tag !== identity.tag) return;
    if (actual) {
      entry.currentCount = Math.min(this.maxIterations, entry.currentCount + 1);
      if (token?.prediction === true) entry.age = Math.min(this.maxAge, entry.age + 1);
      return;
    }
    if (entry.tripCount > 0 && entry.tripCount === entry.currentCount) {
      entry.confidence = Math.min(this.maxConfidence, entry.confidence + 1);
      entry.age = Math.min(this.maxAge, entry.age + 1);
    } else {
      entry.tripCount = entry.currentCount;
      entry.confidence = 0;
      entry.age = 0;
    }
    entry.currentCount = 0;
  }

  reset(): void {
    for (let index = 0; index < this.entries.length; index++) this.entries[index] = this.emptyEntry();
    this.untrackedIterations.clear();
    this.warmup.clear();
    this.updateClock = 0;
    this.loopUseCounter = -1;
    this.randomState = this.initialRandomState;
    this.allocationAttempts = 0;
    this.allocationSuccesses = 0;
  }

  get size(): number { return this.entryCount; }

  /** Exposes the deterministic lookup mapping for focused hardware-profile tests. */
  getIndexingInfo(pc: number): Readonly<{ set: number; tag: number; candidateIndices: readonly number[] }> {
    const identity = this.identity(pc);
    return { set: identity.set, tag: identity.tag, candidateIndices: [...identity.candidateIndices] };
  }

  /** Complete mutable state for source-differential tests (not part of the app API). */
  getReferenceState(): Readonly<Record<string, unknown>> {
    return {
      loopUseCounter: this.loopUseCounter,
      randomState: this.randomState >>> 0,
      entries: this.entries.map((entry) => ({
        tag: entry.tag,
        numIter: entry.tripCount,
        currentIter: entry.currentCount,
        confidence: entry.confidence,
        age: entry.age,
        dir: entry.direction,
      })),
      allocationAttempts: this.allocationAttempts,
      allocationSuccesses: this.allocationSuccesses,
    };
  }

  getDiagnostics(): Readonly<Record<string, unknown>> {
    return {
      entries: this.entryCount,
      associativity: this.associativity,
      indexing: this.useDirectionBit ? 'gem5-TAGE-SC-L-8KB-four-way-skewed' : 'set-associative',
      loopUseCounter: this.useDirectionBit ? this.loopUseCounter : undefined,
      validEntries: this.entries.filter((entry) => entry.valid).length,
      trustedEntries: this.entries.filter((entry) => entry.valid && entry.tripCount > 0
        && (this.useDirectionBit
          ? entry.confidence === this.maxConfidence || entry.confidence * entry.tripCount > 128
          : entry.confidence >= this.minimumConfidence)).length,
      confidenceBits: Math.round(Math.log2(this.maxConfidence + 1)),
      allocationAttempts: this.allocationAttempts,
      allocationSuccesses: this.allocationSuccesses,
      iterationBits: Math.round(Math.log2(this.maxIterations + 1)),
      tagBits: Math.round(Math.log2(this.tagMask + 1)),
    };
  }

  /** gem5 LoopPredictor::condBranchUpdate + loopUpdate for TAGE-SC-L. */
  private updateDirectionAware(
    pc: number,
    identity: LoopIdentity,
    actual: boolean,
    token: LoopToken | undefined,
    options: LoopTripUpdateOptions,
  ): void {
    const finalPrediction = options.finalPrediction ?? options.tagePrediction ?? actual;
    const tagePrediction = options.tagePrediction ?? finalPrediction;

    if (token?.predictionValid && finalPrediction !== token.prediction) {
      const minimum = -(1 << (this.withLoopBits - 1));
      const maximum = (1 << (this.withLoopBits - 1)) - 1;
      this.loopUseCounter = Math.max(minimum, Math.min(maximum,
        this.loopUseCounter + (token.prediction === actual ? 1 : -1)));
    }

    const way = token && token.set === identity.set && token.tag === identity.tag
      ? token.way : this.findWay(identity);
    if (way < 0) {
      // TAGE-SC-L only allocates a loop entry when the complete predictor
      // missed; its reference uses a one-in-four random allocation gate.
      if (!options.allocate) return;
      if ((this.nextRandom() & 3) !== 0) return;
      const startWay = this.nextRandom() & (this.associativity - 1);
      for (let offset = 0; offset < this.associativity; offset++) {
        const candidateWay = (startWay + offset) & (this.associativity - 1);
        const candidate = this.entries[this.entryIndex(identity, candidateWay)]!;
        if (candidate.age === 0) {
          Object.assign(candidate, {
            ...this.emptyEntry(),
            tag: identity.tag,
            valid: true,
            direction: !actual,
            tripCount: 0,
            currentCount: this.initialIterations,
            confidence: 0,
            age: this.initialAge,
          });
          this.allocationSuccesses++;
          break;
        }
        candidate.age = Math.max(0, candidate.age - 1);
        if (this.restrictAllocation) break;
      }
      this.allocationAttempts++;
      return;
    }

    const entry = this.entries[this.entryIndex(identity, way)]!;
    if (!entry.valid && entry.tag !== identity.tag) return;
    if (token?.predictionValid) {
      if (actual !== token.prediction) {
        // A trusted loop prediction that misses frees the entry immediately.
        entry.tripCount = 0;
        entry.age = 0;
        entry.confidence = 0;
        entry.currentCount = 0;
        return;
      }
      if (token.prediction !== tagePrediction || (this.nextRandom() & 7) === 0) {
        entry.age = Math.min(this.maxAge, entry.age + 1);
      }
    }

    entry.currentCount = (entry.currentCount + 1) & this.maxIterations;
    if (entry.currentCount > entry.tripCount) {
      entry.confidence = 0;
      if (entry.tripCount !== 0) {
        entry.tripCount = 0;
        if (this.optionalAgeReset) entry.age = 0;
      }
    }

    if (actual !== entry.direction) {
      if (entry.currentCount === entry.tripCount) {
        entry.confidence = Math.min(this.maxConfidence, entry.confidence + 1);
        if (entry.tripCount < 3) {
          entry.direction = actual;
          entry.tripCount = 0;
          entry.age = 0;
          entry.confidence = 0;
        }
      } else if (entry.tripCount === 0) {
        entry.confidence = 0;
        entry.tripCount = entry.currentCount;
      } else {
        entry.tripCount = 0;
        if (this.optionalAgeReset) entry.age = 0;
        entry.confidence = 0;
      }
      entry.currentCount = 0;
    }
  }

  /** Whether the trained loop-use counter permits an otherwise valid override. */
  shouldOverride(token: LoopToken | undefined): boolean {
    return !!token && token.predictionValid && this.loopUseCounter >= 0;
  }

  private nextRandom(): number {
    let value = this.randomState >>> 0;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    this.randomState = value >>> 0;
    return this.randomState;
  }

  private identity(pc: number): LoopIdentity {
    if (this.useDirectionBit) {
      const rawPc = pc >>> 0;
      const setMask = this.setCount - 1;
      const pcShift = Math.log2(this.setCount);
      // gem5 with MIPS32 instShiftAmt=2: lindex=(PC>>2)^PC, then
      // the set is expanded into four interleaved candidates.
      const mixedPc = (rawPc >>> 2) ^ rawPc;
      const base = (mixedPc & setMask) << 2;
      const bankIndex = (rawPc >>> pcShift) & setMask;
      const tag = ((rawPc >>> pcShift) ^ (rawPc >>> (pcShift + Math.round(Math.log2(this.tagMask + 1))))) & this.tagMask;
      const candidateIndices = Array.from({ length: this.associativity }, (_, way) =>
        (base ^ ((bankIndex >>> way) << 2)) + way);
      return { set: base, tag, candidateIndices };
    }
    const wordPc = pcWordAddress(pc);
    const set = hash32(wordPc, 0x6d2b79f5) % this.setCount;
    const tag = hash32(wordPc, 0x9e3779b9) & this.tagMask;
    return { set, tag, candidateIndices: Array.from({ length: this.associativity }, (_, way) => set * this.associativity + way) };
  }

  private entryIndex(identity: LoopIdentity, way: number): number {
    const index = identity.candidateIndices[way];
    if (index === undefined || index < 0 || index >= this.entries.length) throw new RangeError('Loop-table candidate index is outside the configured table.');
    return index;
  }

  private findWay(identity: LoopIdentity): number {
    for (let way = 0; way < identity.candidateIndices.length; way++) {
      const entry = this.entries[this.entryIndex(identity, way)]!;
      if ((this.useDirectionBit || entry.valid) && entry.tag === identity.tag) return way;
    }
    return -1;
  }

  private allocateWay(identity: LoopIdentity): number {
    for (let way = 0; way < identity.candidateIndices.length; way++) {
      if (!this.entries[this.entryIndex(identity, way)]!.valid) return way;
    }
    for (let attempt = 0; attempt <= this.maxAge; attempt++) {
      for (let way = 0; way < identity.candidateIndices.length; way++) {
        if (this.entries[this.entryIndex(identity, way)]!.age === 0) return way;
      }
      for (let way = 0; way < identity.candidateIndices.length; way++) {
        const entry = this.entries[this.entryIndex(identity, way)]!;
        entry.age = Math.max(0, entry.age - 1);
      }
    }
    return 0;
  }

  private emptyEntry(): LoopEntry {
    return { tag: 0, tripCount: 0, currentCount: 0, confidence: 0, age: 0, valid: false, direction: false };
  }
}
