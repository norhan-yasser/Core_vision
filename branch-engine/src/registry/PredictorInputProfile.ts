/**
 * Predictor Input Profile Validation.
 *
 * Checks that a host trace/simulator can provide every input signal required by
 * the selected predictor configuration. This prevents a rich paper design
 * from silently degrading to a branch-only approximation.
 */
import type { PredictorMetadata } from '../core/types/PredictorMetadata.js';
import { BRANCH_ONLY_INPUTS, type PredictorInputFeature } from '../core/types/PredictorInput.js';

export interface PredictorInputProfileResult {
  readonly compatible: boolean;
  readonly availableInputs: readonly PredictorInputFeature[];
  readonly missingInputs: readonly PredictorInputFeature[];
}

/**
 * Returns the missing required signals for a predictor and source profile.
 * Legacy predictors without an explicit input contract require branch-only data.
 */
export function checkPredictorInputProfile(
  metadata: PredictorMetadata,
  availableInputs: readonly PredictorInputFeature[] = BRANCH_ONLY_INPUTS,
): PredictorInputProfileResult {
  const required = metadata.requiredInputs ?? BRANCH_ONLY_INPUTS;
  const available = new Set(availableInputs);
  const missingInputs = required.filter((input) => !available.has(input));
  return {
    compatible: missingInputs.length === 0,
    availableInputs: [...new Set(availableInputs)],
    missingInputs,
  };
}

/** Throws a descriptive error instead of allowing an implicit reduced-input run. */
export function assertPredictorInputProfile(
  metadata: PredictorMetadata,
  availableInputs: readonly PredictorInputFeature[] = BRANCH_ONLY_INPUTS,
): void {
  const result = checkPredictorInputProfile(metadata, availableInputs);
  if (!result.compatible) {
    throw new Error(
      `Predictor "${metadata.id}" requires input signals not supplied by this trace: ${result.missingInputs.join(', ')}. ` +
      'Select a trace with these signals or choose a separately documented branch-only predictor.',
    );
  }
}
