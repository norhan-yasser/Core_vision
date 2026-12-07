import type { PredictorConfig,ConfigFieldSchema } from '../core/types/PredictorConfig.js';
import type { PredictorMetadata } from '../core/types/PredictorMetadata.js';

function isPowerOfTwo(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 2 && (value & (value - 1)) === 0;
}

/** Validate user-supplied factory configuration against the public catalog schema. */
export function validatePredictorConfig(metadata: PredictorMetadata, config: PredictorConfig = {}): void {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('Predictor configuration must be an object.');
  }

  const fields = new Map<string, ConfigFieldSchema>(metadata.configSchema.map((field) => [field.key, field]));
  for (const [key, value] of Object.entries(config)) {
    const field = fields.get(key);
    if (!field) throw new RangeError(`Unknown configuration option "${key}" for predictor "${metadata.id}".`);

    if (field.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError(`${key} must be a finite number.`);
      }
      if (field.integer === true && !Number.isInteger(value)) {
        throw new TypeError(`${key} must be an integer.`);
      }
      if (field.minimum !== undefined && value < field.minimum) throw new RangeError(`${key} must be >= ${field.minimum}.`);
      if (field.maximum !== undefined && value > field.maximum) throw new RangeError(`${key} must be <= ${field.maximum}.`);
    } else if (field.type === 'boolean') {
      if (typeof value !== 'boolean') throw new TypeError(`${key} must be a boolean.`);
    } else if (field.type === 'select') {
      if (!field.options?.some((option) => option.value === value)) {
        throw new RangeError(`${key} must be one of the configured options.`);
      }
    }
  }

  const effective = { ...metadata.defaultConfig, ...config };
  for (const key of ['tableSize', 'taggedTableSize', 'localPatternTableSize'] as const) {
    const value = effective[key];
    if (value !== undefined && (typeof value !== 'number' || !isPowerOfTwo(value))) {
      throw new RangeError(`${key} must be a power of two >= 2.`);
    }
  }

  const initialState = effective.initialState;
  if (typeof initialState === 'number') {
    if (metadata.id === 'bimodal-2bit') {
      if (!Number.isInteger(initialState) || initialState < 0 || initialState > 3) {
        throw new RangeError('initialState must be an unsigned two-bit value between 0 and 3 for the conventional bimodal predictor.');
      }
    } else {
      const counterBits = metadata.id === 'one-bit-bht' ? 1 : Number(effective.counterBits ?? 2);
      const maximum = (1 << counterBits) - 1;
      if (!Number.isInteger(initialState) || initialState < 0 || initialState > maximum) {
        throw new RangeError(`initialState must be between 0 and ${maximum} for this predictor configuration.`);
      }
    }
  }

  const fastBufferSize = effective.fastBufferSize;
  const maxContexts = effective.maxContexts;
  if (typeof fastBufferSize === 'number' && typeof maxContexts === 'number' && fastBufferSize > maxContexts) {
    throw new RangeError('fastBufferSize cannot exceed maxContexts.');
  }
}
