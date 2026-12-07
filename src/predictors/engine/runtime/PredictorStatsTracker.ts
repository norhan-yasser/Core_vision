/**
 * Predictor Statistics Tracker.
 *
 * Tracks prediction outcomes, squashed branches and accuracy both globally and per static branch address.
 */
import type { PredictorStatsSnapshot } from '../core/types/PredictorStats.js';

/** Mutable counters accumulated for one static branch address. */
interface PcStats { resolved: number; correct: number; mispredictions: number; }
/** Collects total and per-PC statistics for a predictor run. */
export class PredictorStatsTracker {
  private issued = 0; private resolved = 0; private correct = 0; private mispredictions = 0; private squashed = 0;
  private readonly pc = new Map<number, PcStats>();
  /** Records that a new prediction was issued. */
  recordPrediction(): void { this.issued += 1; }
  /** Records a resolved prediction and updates the corresponding PC bucket. */
  recordResolution(pc: number, isCorrect: boolean): void {
    this.resolved += 1; if (isCorrect) this.correct += 1; else this.mispredictions += 1;
    const stats = this.pc.get(pc) ?? { resolved: 0, correct: 0, mispredictions: 0 };
    stats.resolved += 1; if (isCorrect) stats.correct += 1; else stats.mispredictions += 1;
    this.pc.set(pc, stats);
  }
  /** Records the number of younger predictions discarded during recovery. */
  recordSquashed(count: number): void { if (!Number.isInteger(count) || count < 0) throw new RangeError('Squashed count must be non-negative.'); this.squashed += count; }
  /** Returns an immutable snapshot of the accumulated counters. */
  snapshot(): PredictorStatsSnapshot {
    const perPc: Record<string, PcStats> = {};
    for (const [pc, value] of this.pc) perPc[`0x${pc.toString(16).padStart(8, '0')}`] = { ...value };
    return Object.freeze({ predictionsIssued: this.issued, resolvedPredictions: this.resolved, correctPredictions: this.correct, mispredictions: this.mispredictions, squashedPredictions: this.squashed, accuracy: this.resolved === 0 ? 0 : this.correct / this.resolved * 100, mispredictionRate: this.resolved === 0 ? 0 : this.mispredictions / this.resolved * 100, perPc: Object.freeze(perPc) });
  }
  /** Clears all totals and per-PC buckets. */
  reset(): void { this.issued = 0; this.resolved = 0; this.correct = 0; this.mispredictions = 0; this.squashed = 0; this.pc.clear(); }
}