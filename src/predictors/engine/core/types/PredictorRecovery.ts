/**
 * Predictor Recovery Type.
 *
 * Defines the information required to repair speculative predictor state and discard wrong-path predictions.
 */
/**
 * Recovery request for a resolved misprediction.
 * The simulator supplies every younger dynamic branch that was squashed.
 */
export interface PredictorRecovery {
  readonly branchDynamicId: string;
  readonly actualTaken: boolean;
  readonly squashedDynamicIds: readonly string[];
  readonly recoveryCycle?: number;
}