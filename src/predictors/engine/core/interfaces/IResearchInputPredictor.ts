/**
 * Research Input Predictor Interface.
 *
 * Optional event-driven extension for predictors that consume decoded
 * instructions, register values, memory operations, call/return context,
 * fetch blocks, or pipeline timing in addition to ordinary branch records.
 */
import type { PredictorInputEvent } from '../types/PredictorInput.js';

export interface IResearchInputPredictor {
  /** Receives an architectural or microarchitectural event in program order. */
  consumeInput(event: PredictorInputEvent): void;
}

export function isResearchInputPredictor(value: unknown): value is IResearchInputPredictor {
  return typeof value === 'object'
    && value !== null
    && 'consumeInput' in value
    && typeof (value as { consumeInput?: unknown }).consumeInput === 'function';
}
