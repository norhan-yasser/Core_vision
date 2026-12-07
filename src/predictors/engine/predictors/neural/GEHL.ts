/**
 * GEHL (Geometric History Length) Predictor - Neural/Statistical Predictor
 *
 * Combines several signed-counter tables, each associated with a different
 * history length. The lengths grow geometrically, allowing the predictor to
 * represent both short-range and longer-range branch correlations without
 * using one very large history pattern table. T0 uses the branch PC alone; each subsequent bank combines the branch word
 * address with an XOR-folded, bank-specific suffix of global history.
 *
 * Organization:
 * - T0 is indexed by the branch PC; later banks use progressively longer global-history windows.
 * - Each later bank stores a signed counter selected by PC XOR folded history.
 * - The bank counter values are summed into one prediction score.
 *
 * Prediction: A non-negative aggregate score predicts Taken; a negative score
 * predicts Not Taken. Update: The selected counters learn the actual direction
 * only after a misprediction or when the aggregate score is below the configured
 * training threshold, matching the GEHL paper's selective-update rule.
 *
 * Note: This implementation models the GEHL scoring idea with signed counters;
 * it is not a conventional single-vector perceptron.
 */

import { GehlBase } from './base/GehlBase.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for GEHL.
 */
export const GEHL_METADATA: PredictorMetadata = {
    id: "gehl",
    displayName: "GEHL",
    family: "neural",
    description: "Seznec GEHL baseline with a PC-only T0 table, geometric global-history banks, signed counters and selective updates.",
    implementationStatus: "complete",
    researchFidelity: 'paper-algorithm-faithful',
    researchEvidence: [
        { sourceKind: 'published-paper', result: 'algorithm-level-match', url: 'https://jilp.org/cbp/Andre.pdf', details: "Implements the baseline GEHL design: T0 is PC-only; the other tables use distinct geometric global-history lengths; one signed saturated counter per table is summed; training occurs on a miss or when |sum| is below theta. The default eight-bank profile uses the paper's documented 0,2,4,8,16,32,64,128 geometric example and theta=M. The uniform 2K-entry table profile is a software configuration, not a physical storage-budget reproduction." },
    ],
    enabled: true,
    defaultConfig: {
        tableSize: 2048,
        historyBits: 128,
        counterBits: 4,
        historyTables: 8
    },
    configSchema: [
        {
            key: "tableSize",
            label: "Base table size",
            description: "Number of entries in each table in this software profile; must be a power of two.",
            type: "number",
            defaultValue: 2048,
            minimum: 2,
            maximum: 65536,
            integer: true
        },
        {
            key: "historyBits",
            label: "History bits",
            description: "Number of direction-history bits. BigInt-backed histories are supported.",
            type: "number",
            defaultValue: 128,
            minimum: 1,
            maximum: 128,
            integer: true
        },
        {
            key: "counterBits",
            label: "Counter bits",
            description: "Width of each signed GEHL counter (minimum 2 bits).",
            type: "number",
            defaultValue: 4,
            minimum: 2,
            maximum: 8,
            integer: true
        },
        {
            key: "historyTables",
            label: "History tables",
            description: "Number of independently indexed geometric-history counter tables.",
            type: "number",
            defaultValue: 8,
            minimum: 4,
            maximum: 8,
            integer: true
        },
        {
            key: "trainingThreshold",
            label: "Training threshold",
            description: "Selective-update threshold theta; update on a misprediction or when the absolute aggregate score is below theta.",
            type: "number",
            minimum: 0,
            maximum: 255,
            integer: true
        }
    ],
    capabilities: [
        "direction-prediction",
        "dynamic-id",
        "reset",
        "statistics"
    ],
    requiredStaticMetadata: [],
    limitations: ["This implements baseline GEHL; O-GEHL dynamic history-length fitting and dynamic threshold fitting are intentionally separate.", "The default geometric lengths follow the paper's worked eight-component example. The default threshold is M and is derived from the selected bank count unless explicitly overridden. The uniform 2K-entry table geometry and PC-XOR-folded-history mapping are a documented software profile, not a bit-exact physical index-gate or storage-budget reproduction.", "No event-by-event differential comparison against the author's simulator has been performed."],
    paperReference: "Seznec, The O-GEHL Branch Predictor, CBP 2004; expanded as Analysis of the O-Geometric History Length Branch Predictor, ISCA 2005, DOI: 10.1109/ISCA.2005.13 (baseline GEHL selective-update mechanism; O-GEHL dynamic fitting is not included)"
};

export class GEHL extends GehlBase {
    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(GEHL_METADATA, config, false);
    }
}
