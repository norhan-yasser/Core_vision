/**
 * Predictor ID List.
 *
 * Defines the canonical set of predictor identifiers supported by the branch engine.
 */
/** Canonical ID list used by the catalog, factory and integration layer. */
export const PREDICTOR_IDS = [
  'always-taken', 'always-not-taken', 'btfnt', 'opcode-heuristic', 'static-loop', 'cfg-probability', 'compiler-hint', 'profile-guided',
  'one-bit-bht', 'bimodal-2bit', 'n-bit-counter', 'gag', 'gap', 'pag', 'pap', 'gshare', 'gselect', 'tournament', 'agree', 'bi-mode', 'yags', 'skewed', 'path-based', 'loop',
  'perceptron', 'mpp', 'local-perceptron', 'hashed-perceptron', 'piecewise-linear', 'gehl', 'o-gehl',
  'tage', 'l-tage', 'tage-sc', 'tage-sc-l',
  'morsl', 'runlts', 'mpp-tage',
  'rabt', 'offset-free-tage-sc', 'ahead-pipelined-tage',
] as const;

/** Union type derived from the canonical predictor ID list. */
export type PredictorId = typeof PREDICTOR_IDS[number];