/** Exact default LoopPredictor profile from the pinned gem5 L-TAGE source. */

interface LoopEntry {
  numIter: number;
  currentIter: number;
  confidence: number;
  tag: number;
  age: number;
}

export interface Gem5LoopToken {
  readonly hitIndex: number;
  readonly loopTag: number;
  readonly loopPrediction: boolean;
  readonly predictionValid: boolean;
  readonly currentIter: number;
  readonly numIter: number;
  readonly confidence: number;
  readonly age: number;
  readonly finalPrediction: boolean;
}

class LoopRandom {
  private state: number;
  constructor(seed: number) { this.state = (seed >>> 0) || 0x9e3779b9; }
  next(): number {
    let value = this.state;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    this.state = value >>> 0;
    return this.state;
  }
  reset(seed: number): void { this.state = (seed >>> 0) || 0x9e3779b9; }
  get currentState(): number { return this.state >>> 0; }
}

/**
 * gem5 defaults: 256 entries, 4 ways, 14-bit tag/iteration, 2-bit confidence,
 * 8-bit age, no direction bit, no speculation and no index hashing.
 */
export class Gem5LoopPredictor {
  readonly entriesCount = 256;
  readonly associativity = 4;
  private readonly entries: LoopEntry[];
  private readonly loopSetMask = (1 << (8 - 2)) - 1;
  private readonly tagMask = (1 << 14) - 1;
  private readonly iterationMask = (1 << 14) - 1;
  private readonly confidenceThreshold = 3;
  private readonly instShiftAmt: number;
  private readonly random: LoopRandom;
  private readonly randomSeed: number;
  private loopUseCounter = -1;
  private readonly withLoopBits = 7;
  private resolvedBranches = 0;
  private allocations = 0;

  constructor(instShiftAmt = 2, randomSeed = 0x9e3779b9) {
    this.instShiftAmt = instShiftAmt;
    this.randomSeed = randomSeed >>> 0;
    this.random = new LoopRandom(this.randomSeed);
    this.entries = Array.from({ length: this.entriesCount }, () => ({
      numIter: 0, currentIter: 0, confidence: 0, tag: 0, age: 0,
    }));
  }

  predict(pc: number, tagePrediction: boolean): { readonly prediction: boolean; readonly token: Gem5LoopToken } {
    const identity = this.identity(pc);
    let hitIndex = -1;
    for (let way = 0; way < this.associativity; way++) {
      const index = identity.baseIndex + way;
      if (this.entries[index]!.tag === identity.tag) {
        hitIndex = index;
        break;
      }
    }

    let loopPrediction = false;
    let predictionValid = false;
    let currentIter = 0;
    let numIter = 0;
    let confidence = 0;
    let age = 0;
    if (hitIndex >= 0) {
      const entry = this.entries[hitIndex]!;
      currentIter = entry.currentIter;
      numIter = entry.numIter;
      confidence = entry.confidence;
      age = entry.age;
      predictionValid = entry.confidence === this.confidenceThreshold;
      // useDirectionBit=false in the pinned default profile.
      loopPrediction = (currentIter + 1) === numIter ? false : true;
    }

    const finalPrediction = this.loopUseCounter >= 0 && predictionValid
      ? loopPrediction
      : tagePrediction;
    return {
      prediction: finalPrediction,
      token: {
        hitIndex,
        loopTag: identity.tag,
        loopPrediction,
        predictionValid,
        currentIter,
        numIter,
        confidence,
        age,
        finalPrediction,
      },
    };
  }

  /** The source updates WITHLOOP and the loop table before TAGE's tables. */
  update(
    pc: number,
    actualTaken: boolean,
    tagePrediction: boolean,
    token: Gem5LoopToken,
  ): void {
    if (token.predictionValid && token.finalPrediction !== token.loopPrediction) {
      this.loopUseCounter = this.signedCounterUpdate(
        this.loopUseCounter,
        token.loopPrediction === actualTaken,
        this.withLoopBits,
      );
    }

    if (token.hitIndex >= 0) {
      const entry = this.entries[token.hitIndex]!;
      if (token.predictionValid) {
        if (actualTaken !== token.loopPrediction) {
          entry.numIter = 0;
          entry.age = 0;
          entry.confidence = 0;
          entry.currentIter = 0;
          this.resolvedBranches++;
          return;
        } else if (token.loopPrediction !== tagePrediction) {
          entry.age = Math.min(255, entry.age + 1);
        }
      }

      entry.currentIter = (entry.currentIter + 1) & this.iterationMask;
      if (entry.currentIter > entry.numIter) {
        entry.confidence = 0;
        if (entry.numIter !== 0) {
          entry.numIter = 0;
          // optionalAgeReset=true in the reference profile.
          entry.age = 0;
        }
      }

      // useDirectionBit=false: a loop exits when the branch is not taken.
      if (!actualTaken) {
        if (entry.currentIter === entry.numIter) {
          entry.confidence = Math.min(3, entry.confidence + 1);
          // Do not predict loop trip counts 1 or 2.
          if (entry.numIter < 3) {
            entry.numIter = 0;
            entry.age = 0;
            entry.confidence = 0;
          }
        } else if (entry.numIter === 0) {
          // First completed loop nest.
          entry.confidence = 0;
          entry.numIter = entry.currentIter;
        } else {
          // Trip count changed: release the old entry.
          entry.numIter = 0;
          entry.age = 0;
          entry.confidence = 0;
        }
        entry.currentIter = 0;
      }
    } else if (actualTaken) {
      // Source evaluates the RNG gate even though restrictAllocation=false.
      this.random.next();
      const randomWay = this.random.next();
      for (let way = 0; way < this.associativity; way++) {
        const selectedWay = (randomWay + way) & (this.associativity - 1);
        const entry = this.entries[this.entryIndex(pc, selectedWay)]!;
        if (entry.age === 0) {
          entry.tag = token.loopTag;
          entry.numIter = 0;
          entry.age = 255;
          entry.confidence = 0;
          entry.currentIter = 1;
          this.allocations++;
          break;
        }
        entry.age--;
      }
    }
    this.resolvedBranches++;
  }

  reset(): void {
    for (const entry of this.entries) {
      entry.numIter = 0;
      entry.currentIter = 0;
      entry.confidence = 0;
      entry.tag = 0;
      entry.age = 0;
    }
    this.loopUseCounter = -1;
    this.resolvedBranches = 0;
    this.allocations = 0;
    this.random.reset(this.randomSeed);
  }

  getDiagnostics(): Readonly<Record<string, unknown>> {
    return {
      entries: this.entriesCount,
      associativity: this.associativity,
      tagBits: 14,
      iterationBits: 14,
      confidenceBits: 2,
      ageBits: 8,
      useDirectionBit: false,
      useSpeculation: false,
      useHashing: false,
      loopUseCounter: this.loopUseCounter,
      resolvedBranches: this.resolvedBranches,
      allocations: this.allocations,
      entriesWithLearnedTripCount: this.entries.filter((entry) => entry.numIter > 0).length,
      entriesAtMaximumConfidence: this.entries.filter((entry) => entry.confidence === 3).length,
    };
  }

  snapshotState(): Readonly<Record<string, unknown>> {
    return {
      loopUseCounter: this.loopUseCounter,
      entries: this.entries.map((entry) => ({ ...entry })),
      resolvedBranches: this.resolvedBranches,
      allocations: this.allocations,
      randomState: this.random.currentState,
    };
  }

  private identity(pc: number): { readonly baseIndex: number; readonly tag: number } {
    const shiftedPc = pc >>> this.instShiftAmt;
    const baseIndex = (shiftedPc & this.loopSetMask) << 2;
    const tagShift = this.instShiftAmt + 8 - 2;
    const tag = (pc >>> tagShift) & this.tagMask;
    return { baseIndex, tag };
  }

  private entryIndex(pc: number, way: number): number {
    return this.identity(pc).baseIndex + way;
  }

  private signedCounterUpdate(counter: number, up: boolean, bits: number): number {
    const maximum = (1 << (bits - 1)) - 1;
    const minimum = -(1 << (bits - 1));
    return up ? Math.min(maximum, counter + 1) : Math.max(minimum, counter - 1);
  }
}
