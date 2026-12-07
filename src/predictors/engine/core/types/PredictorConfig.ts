/**
 * Predictor Configuration Types.
 *
 * Defines configuration values and their metadata schema for validating predictor options.
 */
/** Primitive value types accepted by predictor configuration. */
/** Read-only map of predictor-specific configuration options. */
export type PredictorConfigValue = string | number | boolean | readonly number[];
export type PredictorConfig = Readonly<Record<string, PredictorConfigValue>>;

/** Describes one configurable field exposed by a predictor. */
export interface ConfigFieldSchema {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly type: 'number' | 'boolean' | 'select';
  /** Omit when the runtime default is derived from other configuration fields. */
  readonly defaultValue?: PredictorConfigValue;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly integer?: boolean;
  readonly options?: readonly { readonly label: string; readonly value: string | number | boolean }[];
}
