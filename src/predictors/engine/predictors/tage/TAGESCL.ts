/**
 * TAGE-SC-L (TAGE with Statistical Corrector and Loop Predictor) - TAGE Variant
 *
 * Extends the TAGE foundation with two specialized correction mechanisms.
 * The statistical corrector combines several history-based signed-counter
 * signals, while the loop predictor learns repeated trip counts and can
 * identify an expected loop exit. These components target different cases:
 * statistical history correlation and highly regular loop behavior.
 *
 * Organization:
 * - TAGE core: primary tagged geometric-history prediction.
 * - Loop predictor: per-PC trip-count and confidence model.
 * - Statistical corrector: GEHL-like signed-counter tables and override score.
 *
 * Prediction order: Start with TAGE, apply an available loop prediction,
 * then run the statistical-corrector chooser over that pre-SC direction.
 * Update: Train each component whose prediction state was recorded, using
 * the actual branch outcome.
 *
 * Scope: the CBP-2016 8KB TAGE geometry, no-skip mask, paired indexing/tags,
 * USE_ALT_ON_NA, loop profile, SC tables/indexes and speculative SC history
 * checkpoint/restore have been compared event-by-event against a pinned,
 * source-derived gem5 reference using identical deterministic RNG draws.
 */
import { TAGEVariantPredictor } from './base/TAGEVariantPredictor.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';

/**
 * Metadata and default configuration for TAGE-SC-L.
 */
export const TAGE_SC_L_METADATA: PredictorMetadata = {
    id: "tage-sc-l",
    displayName: "TAGE-SC-L",
    family: "tage",
    description: "Source-matched CBP-2016 8KB TAGE-SC-L profile: interleaved TAGE banks, USE_ALT_ON_NA, loop predictor, GEHL corrector and speculative history recovery.",
    implementationStatus: "complete",
    researchFidelity: 'reference-equivalent',
    researchEvidence: [
        { sourceKind: 'independent-implementation', result: 'matches', url: 'https://github.com/gem5/gem5/tree/9d368896ce119c17e1289dcbb18f33624724b843/src/cpu/pred', details: "Matched the pinned gem5 8KB profile over 476 deterministic conditional-branch events. Each event compares final and component predictions, all TAGE indices/tags and folded components, GEHL and bias indices, loop decision state, full TAGE/loop/SC state hashes before and after resolution, path/direction histories, recovery and reset. Both implementations consume identical injected xorshift draws; gem5's native Random::genRandom() seed-to-stream implementation is not claimed." },
        { sourceKind: 'published-paper', result: 'partial-match', url: 'https://jilp.org/cbp2016/paper/AndreSeznecLimited.pdf', details: "The implementation targets the published CBP-2016 8KB profile as concretely specified by the pinned gem5 implementation. The 64KB profile is a separate configuration and is not represented by this predictor ID." },
    ],
    enabled: true,
    defaultConfig: {
        tableSize: 4096,
        historyBits: 1000,
        taggedTables: 30,
        taggedTableSize: 128,
        tagBits: 12,
        historyLengths: [4, 4, 6, 6, 9, 9, 13, 13, 19, 19, 29, 29, 43, 43, 63, 63, 94, 94, 139, 139, 206, 206, 306, 306, 454, 454, 674, 674, 1000, 1000],
        tageScLProfile: true,
        noSkip: [0, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1],
        randomSeed: 0x6d2b79f5,
        firstLongTagTable: 11,
        shortTagsTageFactor: 9,
        longTagsTageFactor: 17,
        pathHistBits: 27,
        logUResetPeriod: 10,
        maxNumAlloc: 2,
        logRatioBiModalHystEntries: 2,
        loopConfidence: 15,
        loopTableEntries: 8,
        loopAssociativity: 4,
        loopTagBits: 10,
        loopIterationBits: 10,
        loopConfidenceBits: 4,
        loopAgeBits: 4,
        loopUseDirectionBit: true,
        loopUseHashing: true,
        loopRestrictAllocation: true,
        loopInitialIteration: 0,
        loopInitialAge: 7,
        loopUseSpeculation: false,
        loopOptionalAgeReset: false,
        loopRandomSeed: 0x9e3779b9
    },
    configSchema: [
        {
            key: "tableSize",
            label: "Base table size",
            description: "Number of PC-indexed entries; must be a power of two.",
            type: "number",
            defaultValue: 4096,
            minimum: 2,
            maximum: 65536,
            integer: true
        },
        {
            key: "historyBits",
            label: "History bits",
            description: "Number of direction-history bits. BigInt-backed histories are supported.",
            type: "number",
            defaultValue: 1000,
            minimum: 4,
            maximum: 4096,
            integer: true
        },
        {
            key: "taggedTables",
            label: "Tagged tables",
            description: "Number of geometric-history tagged components.",
            type: "number",
            defaultValue: 30,
            minimum: 2,
            maximum: 30,
            integer: true
        },
        {
            key: "taggedTableSize",
            label: "Tagged table size",
            description: "Entries in each tagged component; must be a power of two.",
            type: "number",
            defaultValue: 128,
            minimum: 8,
            maximum: 4096,
            integer: true
        },
        {
            key: "tagBits",
            label: "Tag bits",
            description: "Width of partial tags stored in tagged components.",
            type: "number",
            defaultValue: 12,
            minimum: 4,
            maximum: 16,
            integer: true
        },
        {
            key: "loopConfidence",
            label: "Loop confidence",
            description: "Minimum confidence required before loop correction is used.",
            type: "number",
            defaultValue: 15,
            minimum: 1,
            maximum: 15,
            integer: true
        },
        {
            key: "loopTableEntries", label: "Loop-table entries", description: "The CBP-2016 8KB profile uses 8 entries: two sets with four ways each.", type: "number", defaultValue: 8, minimum: 4, maximum: 8, integer: true
        },
        {
            key: "loopAssociativity", label: "Loop-table associativity", description: "The CBP-2016 8KB profile uses 4 ways.", type: "number", defaultValue: 4, minimum: 1, maximum: 4, integer: true
        },
        {
            key: "loopTagBits", label: "Loop-table tag bits", description: "The CBP-2016 8KB profile uses 10 tag bits.", type: "number", defaultValue: 10, minimum: 4, maximum: 10, integer: true
        },
        {
            key: "loopIterationBits", label: "Loop iteration bits", description: "The CBP-2016 8KB profile uses 10 iteration bits.", type: "number", defaultValue: 10, minimum: 4, maximum: 10, integer: true
        },
        {
            key: "loopConfidenceBits", label: "Loop confidence bits", description: "The CBP-2016 8KB profile uses 4 confidence bits.", type: "number", defaultValue: 4, minimum: 1, maximum: 4, integer: true
        },
        {
            key: "loopAgeBits", label: "Loop age bits", description: "The CBP-2016 8KB profile uses 4 age bits.", type: "number", defaultValue: 4, minimum: 1, maximum: 4, integer: true
        }
    ],
    capabilities: [
        "direction-prediction",
        "dynamic-id",
        "reset",
        "statistics"
    ],
    requiredStaticMetadata: [],
    limitations: [
        "Reference equivalence is scoped to the pinned gem5 CBP-2016 8KB software profile and the tested MIPS32 conditional-branch event contract. The same injected deterministic random draws are used on both sides; gem5 native Random::genRandom() seed-to-stream behavior is not cloned.",
        "This is a software predictor model, not an RTL or commercial-CPU implementation claim. The distinct 64KB TAGE-SC-L profile is not included."
    ],
    paperReference: "Seznec et al., TAGE-SC-L, CBP 2016; 8KB statistical corrector and loop configuration based on gem5"
};

export class TAGESCL extends TAGEVariantPredictor {
    constructor(config: Readonly<Record<string, unknown>> = {}) {
        super(TAGE_SC_L_METADATA, config);
    }
}
