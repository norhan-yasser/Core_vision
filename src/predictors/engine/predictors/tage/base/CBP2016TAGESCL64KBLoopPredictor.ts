/**
 * Source-derived four-way loop predictor from Jimenez Submission 53's
 * bundled 64-KiB CBP-2016 TAGE-SC-L header.
 *
 * This module deliberately keeps prediction-time loop state separate from
 * the TAGE/SC tables. Callers must execute speculative history update before
 * resolving an older misprediction, and must pass the shared MYRANDOM stream
 * (normally CBP2016TAGESCL64KBTageLookup.nextRandom) in source callback order.
 */
import type { CBP2016TAGESCL64KBActiveRandomHistory } from './CBP2016TAGESCL64KBTageLookup.js';

const LOOP_LOG_ENTRIES = 5;
const LOOP_ENTRIES = 1 << LOOP_LOG_ENTRIES;
const LOOP_TAG_BITS = 10;
const LOOP_ITERATION_BITS = 10;
const LOOP_CONFIDENCE_MAX = 15;
const LOOP_ITERATION_MASK = (1 << LOOP_ITERATION_BITS) - 1;
const LOOP_TAG_MASK = (1 << LOOP_TAG_BITS) - 1;

export interface CBP2016TAGESCL64KBLoopEntry {
  readonly nbIter: number;
  readonly confidence: number;
  readonly currentIter: number;
  readonly tag: number;
  readonly age: number;
  readonly direction: boolean;
}

export interface CBP2016TAGESCL64KBLoopSnapshot {
  readonly entries: readonly CBP2016TAGESCL64KBLoopEntry[];
  readonly withLoop: number;
}

export interface CBP2016TAGESCL64KBLoopRandomSource {
  next(activeHistory: CBP2016TAGESCL64KBActiveRandomHistory): number;
}

export interface CBP2016TAGESCL64KBLoopPrediction {
  readonly pc: number;
  readonly tagePrediction: boolean;
  readonly loopPrediction: boolean;
  readonly loopValid: boolean;
  readonly selectedByLoop: boolean;
  readonly prediction: boolean;
  readonly hitWay: number;
  readonly lookupBase: number;
  readonly bankIndex: number;
  readonly tag: number;
  readonly withLoopAtPrediction: number;
  /** Prediction-time copy of the complete loop table and chooser. */
  readonly checkpoint: CBP2016TAGESCL64KBLoopSnapshot;
}

export interface CBP2016TAGESCL64KBLoopUpdateResult {
  readonly speculativeHistoryUpdated: boolean;
  readonly recoveredAfterMisprediction: boolean;
  readonly loopCounterUpdated: boolean;
  readonly randomCalls: number;
  readonly withLoopBefore: number;
  readonly withLoopAfter: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function saturatingUpdate(current: number, taken: boolean, bits: number): number {
  const minimum = -(1 << (bits - 1));
  const maximum = (1 << (bits - 1)) - 1;
  return clamp(current + (taken ? 1 : -1), minimum, maximum);
}

function createEmptyEntry(): CBP2016TAGESCL64KBLoopEntry {
  return Object.freeze({
    nbIter: 0,
    confidence: 0,
    currentIter: 0,
    tag: 0,
    age: 0,
    direction: false,
  });
}

function cloneEntry(entry: CBP2016TAGESCL64KBLoopEntry): CBP2016TAGESCL64KBLoopEntry {
  return Object.freeze({
    nbIter: entry.nbIter,
    confidence: entry.confidence,
    currentIter: entry.currentIter,
    tag: entry.tag,
    age: entry.age,
    direction: entry.direction,
  });
}

interface LoopLookup {
  readonly base: number;
  readonly bankIndex: number;
  readonly tag: number;
  readonly hitWay: number;
  readonly valid: boolean;
  readonly prediction: boolean;
}

function calculateLookup(pc: number, entries: readonly CBP2016TAGESCL64KBLoopEntry[]): LoopLookup {
  const lookupBase = (((pc ^ (pc >>> 2)) & ((1 << (LOOP_LOG_ENTRIES - 2)) - 1)) << 2) >>> 0;
  const bankIndex = ((pc >>> (LOOP_LOG_ENTRIES - 2)) & ((1 << (LOOP_LOG_ENTRIES - 2)) - 1)) >>> 0;
  let tag = ((pc >>> (LOOP_LOG_ENTRIES - 2)) & ((1 << (2 * LOOP_TAG_BITS)) - 1)) >>> 0;
  tag ^= tag >>> LOOP_TAG_BITS;
  tag &= LOOP_TAG_MASK;

  for (let way = 0; way < 4; way += 1) {
    const index = (lookupBase ^ ((bankIndex >>> way) << 2)) + way;
    const entry = entries[index] ?? createEmptyEntry();
    if (entry.tag !== tag) continue;
    const valid = entry.confidence === LOOP_CONFIDENCE_MAX
      || entry.confidence * entry.nbIter > 128;
    const prediction = entry.currentIter + 1 === entry.nbIter
      ? !entry.direction
      : entry.direction;
    return Object.freeze({
      base: lookupBase,
      bankIndex,
      tag,
      hitWay: way,
      valid,
      prediction,
    });
  }
  return Object.freeze({
    base: lookupBase,
    bankIndex,
    tag,
    hitWay: -1,
    valid: false,
    prediction: false,
  });
}

/** Exact four-way skewed-associative loop predictor state machine. */
export class CBP2016TAGESCL64KBLoopPredictor {
  private entries: CBP2016TAGESCL64KBLoopEntry[] = Array.from(
    { length: LOOP_ENTRIES },
    createEmptyEntry,
  );
  private withLoop = -1;
  private readonly pending = new Set<object>();
  private readonly speculativelyUpdated = new Set<object>();

  predict(pc: number, tagePrediction: boolean): CBP2016TAGESCL64KBLoopPrediction {
    if (!Number.isInteger(pc) || pc < 0 || pc > 0xffff_ffff) {
      throw new RangeError('PC must be an unsigned 32-bit address.');
    }
    if (typeof tagePrediction !== 'boolean') throw new TypeError('TAGE prediction must be a boolean.');

    const checkpoint = this.snapshot();
    const lookup = calculateLookup(pc >>> 0, checkpoint.entries);
    const selectedByLoop = this.withLoop >= 0 && lookup.valid;
    const prediction = selectedByLoop ? lookup.prediction : tagePrediction;
    const token = Object.freeze({
      pc: pc >>> 0,
      tagePrediction,
      loopPrediction: lookup.prediction,
      loopValid: lookup.valid,
      selectedByLoop,
      prediction,
      hitWay: lookup.hitWay,
      lookupBase: lookup.base,
      bankIndex: lookup.bankIndex,
      tag: lookup.tag,
      withLoopAtPrediction: this.withLoop,
      checkpoint,
    });
    this.pending.add(token);
    return token;
  }

  /**
   * Match the loop-specific side effects of the author's HistoryUpdate().
   * `finalPrediction` is the complete TAGE-SC-L direction after the loop
   * override and SC; `token.tagePrediction` remains the pre-loop TAGE output.
   */
  speculativeHistoryUpdate(
    token: CBP2016TAGESCL64KBLoopPrediction,
    finalPrediction: boolean,
    activeHistory: CBP2016TAGESCL64KBActiveRandomHistory,
    randomSource: CBP2016TAGESCL64KBLoopRandomSource,
  ): CBP2016TAGESCL64KBLoopUpdateResult {
    this.assertPending(token);
    if (this.speculativelyUpdated.has(token)) throw new Error('Loop prediction token already received speculative history update.');
    if (typeof finalPrediction !== 'boolean') throw new TypeError('Final prediction must be a boolean.');
    const before = this.withLoop;
    let randomCalls = 0;
    const random = (): number => {
      randomCalls += 1;
      return this.nextRandom(randomSource, activeHistory);
    };

    let loopCounterUpdated = false;
    if (token.loopValid && finalPrediction !== token.loopPrediction) {
      this.withLoop = saturatingUpdate(this.withLoop, token.loopPrediction === finalPrediction, 7);
      loopCounterUpdated = true;
    }
    this.updateLoopTable(token, finalPrediction, false, random);
    this.speculativelyUpdated.add(token);
    return Object.freeze({
      speculativeHistoryUpdated: true,
      recoveredAfterMisprediction: false,
      loopCounterUpdated,
      randomCalls,
      withLoopBefore: before,
      withLoopAfter: this.withLoop,
    });
  }

  /** Re-evaluate a branch using the loop table/WITHLOOP checkpoint saved at fetch. */
  predictFromCheckpoint(
    pc: number,
    tagePrediction: boolean,
    checkpoint: CBP2016TAGESCL64KBLoopSnapshot,
  ): CBP2016TAGESCL64KBLoopPrediction {
    if (!Number.isInteger(pc) || pc < 0 || pc > 0xffff_ffff) {
      throw new RangeError('PC must be an unsigned 32-bit address.');
    }
    if (typeof tagePrediction !== 'boolean') throw new TypeError('TAGE prediction must be a boolean.');
    const lookup = calculateLookup(pc >>> 0, checkpoint.entries);
    const selectedByLoop = checkpoint.withLoop >= 0 && lookup.valid;
    const prediction = selectedByLoop ? lookup.prediction : tagePrediction;
    return Object.freeze({
      pc: pc >>> 0,
      tagePrediction,
      loopPrediction: lookup.prediction,
      loopValid: lookup.valid,
      selectedByLoop,
      prediction,
      hitWay: lookup.hitWay,
      lookupBase: lookup.base,
      bankIndex: lookup.bankIndex,
      tag: lookup.tag,
      withLoopAtPrediction: checkpoint.withLoop,
      checkpoint,
    });
  }

  /**
   * Match the author's resolution-time loop correction. A misprediction
   * restores the prediction-time ltable/WITHLOOP checkpoint, then trains or
   * allocates from that checkpoint using the resolved direction.
   */
  resolve(
    token: CBP2016TAGESCL64KBLoopPrediction,
    actualTaken: boolean,
    finalPrediction: boolean,
    activeHistory: CBP2016TAGESCL64KBActiveRandomHistory,
    randomSource: CBP2016TAGESCL64KBLoopRandomSource,
    resolutionToken: CBP2016TAGESCL64KBLoopPrediction = token,
  ): CBP2016TAGESCL64KBLoopUpdateResult {
    this.assertPending(token);
    if (!this.speculativelyUpdated.has(token)) throw new Error('Loop prediction token must be speculatively updated before resolution.');
    if (typeof actualTaken !== 'boolean' || typeof finalPrediction !== 'boolean') {
      throw new TypeError('Resolved and predicted directions must be booleans.');
    }
    const before = this.withLoop;
    let randomCalls = 0;
    const random = (): number => {
      randomCalls += 1;
      return this.nextRandom(randomSource, activeHistory);
    };

    let loopCounterUpdated = false;
    if (finalPrediction !== actualTaken) {
      this.restore(token.checkpoint);
      if (resolutionToken.loopValid && finalPrediction !== resolutionToken.loopPrediction) {
        this.withLoop = saturatingUpdate(this.withLoop, resolutionToken.loopPrediction === actualTaken, 7);
        loopCounterUpdated = true;
      }
      this.updateLoopTable(resolutionToken, actualTaken, true, random);
    }
    this.pending.delete(token);
    this.speculativelyUpdated.delete(token);
    return Object.freeze({
      speculativeHistoryUpdated: false,
      recoveredAfterMisprediction: finalPrediction !== actualTaken,
      loopCounterUpdated,
      randomCalls,
      withLoopBefore: before,
      withLoopAfter: this.withLoop,
    });
  }

  snapshot(): CBP2016TAGESCL64KBLoopSnapshot {
    return Object.freeze({
      entries: Object.freeze(this.entries.map(cloneEntry)),
      withLoop: this.withLoop,
    });
  }

  restore(snapshot: CBP2016TAGESCL64KBLoopSnapshot): void {
    if (!snapshot || !Array.isArray(snapshot.entries) || snapshot.entries.length !== LOOP_ENTRIES) {
      throw new RangeError(`Loop snapshot must contain exactly ${LOOP_ENTRIES} entries.`);
    }
    if (!Number.isInteger(snapshot.withLoop) || snapshot.withLoop < -64 || snapshot.withLoop > 63) {
      throw new RangeError('Loop chooser must be an integer in [-64, 63].');
    }
    const copied = snapshot.entries.map((entry, index) => {
      if (!entry || !Number.isInteger(entry.nbIter) || entry.nbIter < 0 || entry.nbIter > LOOP_ITERATION_MASK
        || !Number.isInteger(entry.confidence) || entry.confidence < 0 || entry.confidence > LOOP_CONFIDENCE_MAX
        || !Number.isInteger(entry.currentIter) || entry.currentIter < 0 || entry.currentIter > LOOP_ITERATION_MASK
        || !Number.isInteger(entry.tag) || entry.tag < 0 || entry.tag > LOOP_TAG_MASK
        || !Number.isInteger(entry.age) || entry.age < 0 || entry.age > LOOP_CONFIDENCE_MAX
        || typeof entry.direction !== 'boolean') {
        throw new RangeError(`Loop snapshot entry ${index} contains a field outside the author width.`);
      }
      return cloneEntry(entry);
    });
    this.entries = copied;
    this.withLoop = snapshot.withLoop;
  }


  /** Restore outstanding loop tokens that existed at the parent checkpoint. */
  restorePendingTokens(
    tokens: readonly CBP2016TAGESCL64KBLoopPrediction[],
    speculativelyUpdated: readonly CBP2016TAGESCL64KBLoopPrediction[],
  ): void {
    this.pending.clear();
    this.speculativelyUpdated.clear();
    for (const token of tokens) this.pending.add(token);
    for (const token of speculativelyUpdated) this.speculativelyUpdated.add(token);
  }

  private assertPending(token: CBP2016TAGESCL64KBLoopPrediction): void {
    if (!token || typeof token !== 'object' || !this.pending.has(token)) {
      throw new Error('Loop update requires an unused prediction token from this instance.');
    }
  }

  private nextRandom(
    source: CBP2016TAGESCL64KBLoopRandomSource,
    activeHistory: CBP2016TAGESCL64KBActiveRandomHistory,
  ): number {
    if (!source || typeof source.next !== 'function') throw new TypeError('A shared Submission 53 random source is required.');
    const value = source.next(activeHistory);
    if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
      throw new RangeError('Shared random source must return an unsigned 32-bit integer.');
    }
    return value >>> 0;
  }

  private writeEntry(index: number, entry: CBP2016TAGESCL64KBLoopEntry): void {
    this.entries[index] = cloneEntry(entry);
  }

  private updateLoopTable(
    token: CBP2016TAGESCL64KBLoopPrediction,
    taken: boolean,
    allocate: boolean,
    random: () => number,
  ): void {
    if (token.hitWay >= 0) {
      const index = (token.lookupBase ^ ((token.bankIndex >>> token.hitWay) << 2)) + token.hitWay;
      const entry = this.entries[index]!;
      let age = entry.age;
      if (token.loopValid) {
        if (taken !== token.loopPrediction) {
          this.writeEntry(index, {
            ...entry,
            nbIter: 0,
            age: 0,
            confidence: 0,
            currentIter: 0,
          });
          return;
        }
        if ((token.loopPrediction !== token.tagePrediction) || ((random() & 7) === 0)) {
          if (age < LOOP_CONFIDENCE_MAX) age += 1;
        }
      }

      let currentIter = (entry.currentIter + 1) & LOOP_ITERATION_MASK;
      let nbIter = entry.nbIter;
      let confidence = entry.confidence;
      let direction = entry.direction;
      if (currentIter > nbIter) {
        confidence = 0;
        nbIter = 0;
      }
      if (taken !== direction) {
        if (currentIter === nbIter) {
          if (confidence < LOOP_CONFIDENCE_MAX) confidence += 1;
          if (nbIter < 3) {
            direction = taken;
            nbIter = 0;
            age = 0;
            confidence = 0;
          }
        } else if (nbIter === 0) {
          confidence = 0;
          nbIter = currentIter;
        } else {
          nbIter = 0;
          confidence = 0;
        }
        currentIter = 0;
      }
      this.writeEntry(index, { nbIter, confidence, currentIter, tag: entry.tag, age, direction });
      return;
    }

    if (!allocate) return;
    const startWay = random() & 3;
    if ((random() & 3) !== 0) return;
    for (let offset = 0; offset < 4; offset += 1) {
      const way = (startWay + offset) & 3;
      const index = (token.lookupBase ^ ((token.bankIndex >>> way) << 2)) + way;
      const entry = this.entries[index]!;
      if (entry.age === 0) {
        this.writeEntry(index, {
          nbIter: 0,
          confidence: 0,
          currentIter: 0,
          tag: token.tag,
          age: 7,
          direction: !taken,
        });
        break;
      }
      this.writeEntry(index, { ...entry, age: entry.age - 1 });
      // Preserve Submission 53's unconditional break after the first way.
      break;
    }
  }
}

export const CBP2016_TAGESCL_64KB_LOOP = Object.freeze({
  entries: LOOP_ENTRIES,
  ways: 4,
  logEntries: LOOP_LOG_ENTRIES,
  tagBits: LOOP_TAG_BITS,
  iterationBits: LOOP_ITERATION_BITS,
  confidenceMaximum: LOOP_CONFIDENCE_MAX,
} as const);
