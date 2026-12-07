/**
 * TAGE-SC (TAGE with Statistical Corrector) Predictor - TAGE Variant
 *
 * Combines TAGE's tagged-history provider selection with a statistical
 * correction path. The corrector uses several signed-counter tables indexed
 * from the PC and different global-history lengths. Their aggregate score
 * provides an additional direction signal, particularly when the primary TAGE
 * prediction is not sufficiently reliable.
 *
 * Organization:
 * - TAGE core: base and tagged geometric-history tables.
 * - Statistical corrector: multiple history-indexed signed-counter banks.
 * - Override threshold: determines when the corrector score can replace TAGE.
 *
 * Prediction: Start with TAGE, then use the corrector direction when its score
 * reaches the configured override threshold. Update: Train TAGE and the
 * corrector tables from the resolved outcome.
 *
 * Scope: The active statistical-corrector path is paired with the CBP-NG
 * 2025 author-derived 28-table/28-bank TAGE core and history state. The
 * pinned author reference now matches every one of 3,524 conditional
 * predictions on the exported 20,000-instruction GCC trace after explicit
 * RNG/GEHL width normalization. Full mutable TAGE/SC state and pipeline
 * in-flight/recovery equivalence remain separate validation gates.
 */
import { TAGEVariantPredictor } from './base/TAGEVariantPredictor.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for TAGE-SC.
 */
export const TAGE_SC_METADATA: PredictorMetadata = {
    id: "tage-sc",
    displayName: "TAGE-SC",
    family: "tage",
    description: "CBP-NG 2025 Seznec TAGE-SC: source-derived 28 logical TAGE tables globally interleaved over 28 physical banks, two-way partial-skewed associativity, 14-bit tags, bimodal hysteresis, provider selection, filtered allocation/usefulness lifecycle and active statistical-corrector/history profile. The pinned author reference matches all 3,524 conditional predictions on the 20,000-instruction GCC trace; full mutable state parity remains pending.",
    implementationStatus: "educational",
    researchFidelity: 'unverified',
    researchEvidence: [
        { sourceKind: 'independent-implementation', result: 'partial-match', url: 'https://github.com/AmpereComputing/cbp-ng/blob/5ceea8358ddbab94e5621e2536530b860cc1e5b7/seznec_cbp2025.h', details: "The active SC families, 28-table/28-bank TAGE geometry, partial-skewed lookup, 14-bit tags, source-style provider metadata and filtered allocation/usefulness lifecycle are translated from the author source. On the corrected normalized author executable, all 3,524 serial conditional predictions match the TypeScript implementation on the 20,000-instruction gcc_test_trace; both sides report 420 mispredictions. Internal mutable-state parity and pipeline in-flight/recovery equivalence remain unverified." },
        { sourceKind: 'published-paper', result: 'partial-match', url: 'https://cbp-ng.bpchamp.com/program', details: "The CBP-NG 2025 profile now includes a separate source-derived TAGE core with 28 logical tables, 28 globally interleaved physical banks, two-way partial-skewed associativity, 14-bit tags, 5-bit-per-control-flow history folding and the author allocation/usefulness policy. The pinned implementation's prediction stream matches 3,524/3,524 author predictions on the checked GCC trace. Full internal-state and speculative pipeline equivalence remain pending." },
        { sourceKind: 'author-implementation', result: 'partial-match', url: 'https://github.com/AmpereComputing/cbp-ng/blob/main/seznec_cbp2025.h', revision: 'CBP-NG commit 5ceea8358ddbab94e5621e2536530b860cc1e5b7', details: "The 28-bank interleaved TAGE geometry, gindex/gtag/path-fold equations, bimodal hysteresis, provider/alternate/high-confidence lookup, partial-skewed second-way address, re-skew replacement, filtered allocation, 3-bit usefulness aging and 5-bit-per-event history folding have been translated. The corrected normalized author executable matches all 3,524 conditional predictions on the checked trace. Full mutable-state parity and in-flight behavior remain separate gates because the author reference driver is serial." },
        { sourceKind: 'independent-implementation', result: 'partial-match', url: 'https://github.com/AmpereComputing/cbp-ng/blob/5ceea8358ddbab94e5621e2536530b860cc1e5b7/seznec_cbp2025.h', revision: 'source-equation differential added 2026-12-06', details: "An independent defined-width C++ event-stream transcription now matches the TypeScript auxiliary-history state over 2,400 mixed control-flow events and 22 checkpoints, including the 8,192-entry ring wrap, all four local histories, IMLI, 5,000 direction bits and all 84 folded registers. TAGE/SC table state, prediction decisions, RNG/allocation and whole-predictor reference.cpp equivalence remain unverified." },
    ],
    enabled: true,
    defaultConfig: {
        tableSize: 32768,
        historyBits: 5000,
        taggedTables: 28,
        taggedTableSize: 2048,
        tagBits: 14,
        historyLengths: [15, 25, 35, 45, 55, 65, 80, 95, 110, 130, 155, 180, 215, 250, 300, 350, 415, 490, 580, 680, 805, 950, 1125, 1325, 1845, 2575, 3590, 5000],
    },
    configSchema: [
        {
            key: "tableSize",
            label: "Base table size",
            description: "Fixed to the CBP-NG 2025 author profile.",
            type: "number",
            defaultValue: 32768,
            minimum: 32768,
            maximum: 32768,
            integer: true
        },
        {
            key: "historyBits",
            label: "History bits",
            description: "Fixed to the 5,000-bit CBP-NG 2025 author direction-history profile.",
            type: "number",
            defaultValue: 5000,
            minimum: 5000,
            maximum: 5000,
            integer: true
        },
        {
            key: "taggedTables",
            label: "Tagged tables",
            description: "Fixed to the 28 logical TAGE tables in the CBP-NG 2025 author design.",
            type: "number",
            defaultValue: 28,
            minimum: 28,
            maximum: 28,
            integer: true
        },
        {
            key: "taggedTableSize",
            label: "Tagged table size",
            description: "Entries in each tagged component; must be a power of two.",
            type: "number",
            defaultValue: 2048,
            minimum: 2048,
            maximum: 2048,
            integer: true
        },
        {
            key: "tagBits",
            label: "Tag bits",
            description: "Fixed to the author's 14-bit partial tags.",
            type: "number",
            defaultValue: 14,
            minimum: 14,
            maximum: 14,
            integer: true
        },
    ],
    capabilities: [
        "direction-prediction",
        "dynamic-id",
        "reset",
        "statistics"
    ],
    requiredStaticMetadata: [],
    optionalInputs: ['unconditional-branch-outcome', 'call-stack'],
    limitations: [
        "The pinned author reference matches all 3,524 serial conditional predictions on the 20,000-instruction GCC trace after defined-width normalization. Complete mutable TAGE/SC table and history-state equivalence is not yet established; the 2,400-event independent auxiliary-history differential passes separately.",
        "The new final-state differential compares 293,473 author/TypeScript TAGE-SC state fields, including provider-related table state, allocation and RNG state. Run it against the pinned author reference before claiming final-state equivalence; per-event token/state and in-flight/recovery parity remain separate gates.",
        "The author allocation filters, weak-provider/alternate updates, PSK replacement move, usefulness aging and threshold/tick policies are ported. Resolution-time random context now uses a temporary post-actual history projection, matching reference.cpp's history_update-before-update ordering for serial streams; younger in-flight scheduling still differs from that standalone driver.",
        "The pinned author GINDEX mask has signed-int undefined behavior for active long histories, and the MYRANDOM mixer can overflow signed int; TypeScript uses an explicit 64-bit mask and intended 32-bit RNG wrap rather than claiming portable compiled-C++ parity for those expressions.",
        "The history side-channel for unconditional control flow is optional. If the simulator omits direct/indirect jumps, calls or returns, the corresponding GH/path/IMLI histories are incomplete.",
        "The serial author prediction differential passes 3,524/3,524 conditional decisions on the checked trace. The final-state comparator now checks the full TAGE/SC/history snapshot; pipeline in-flight/recovery parity and official trace benchmarking remain separate gates. Whole-predictor status remains educational/unverified until those checks are complete."
    ],
    paperReference: "Seznec, CBP-NG 2025 TAGE-SC author implementation (seznec_cbp2025.h)"
};

export class TAGESC extends TAGEVariantPredictor {
    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(TAGE_SC_METADATA, config);
    }
}
