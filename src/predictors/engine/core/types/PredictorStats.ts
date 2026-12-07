/**
 * Predictor Statistics Types.
 *
 * Defines the immutable statistics snapshot returned by the runtime statistics tracker.
 */
/** Immutable aggregate and per-PC prediction statistics. */
export interface PredictorStatsSnapshot {
  readonly predictionsIssued: number;
  readonly resolvedPredictions: number;
  readonly correctPredictions: number;
  readonly mispredictions: number;
  readonly squashedPredictions: number;
  readonly accuracy: number;
  readonly mispredictionRate: number;
  readonly perPc?: Readonly<Record<string, { readonly resolved: number; readonly correct: number; readonly mispredictions: number }>>;
}