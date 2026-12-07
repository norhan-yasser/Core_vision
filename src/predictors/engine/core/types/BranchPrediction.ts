/**
 * Branch Prediction Type.
 *
 * Defines the serializable prediction result returned by a predictor.
 */
/**
 * Serializable prediction returned for one dynamic branch.
 * The engine predicts direction only; it does not select a target address.
 */
export interface BranchPrediction {
  /** Dynamic branch ID this prediction belongs to. */
  readonly dynamicId: string;
  /** True when the predictor selects the taken direction. */
  readonly predictedTaken: boolean;
  /** Optional confidence score normalized to the inclusive range 0..1. */
  readonly confidence?: number;
  /** Optional read-only diagnostic details for development and evaluation. */
  readonly debugInfo?: Readonly<Record<string, unknown>>;
}