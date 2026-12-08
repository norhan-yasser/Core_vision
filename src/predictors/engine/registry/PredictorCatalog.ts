/**
 * Predictor Catalog.
 *
 * Collects metadata exported by each predictor implementation. Algorithm
 * configuration and documentation live beside the algorithm itself.
 */
import type { PredictorMetadata, PredictorFamily } from '../core/types/PredictorMetadata.js';
import { PREDICTOR_IDS, type PredictorId } from './PredictorIds.js';
import { BIMODAL_2BIT_METADATA } from '../predictors/dynamic/counters/Bimodal2Bit.js';
import { N_BIT_COUNTER_METADATA } from '../predictors/dynamic/counters/NBitCounter.js';
import { ONE_BIT_BHT_METADATA } from '../predictors/dynamic/counters/OneBitBHT.js';
import { AGREE_METADATA } from '../predictors/dynamic/hybrid/Agree.js';
import { BI_MODE_METADATA } from '../predictors/dynamic/hybrid/BiMode.js';
import { TOURNAMENT_METADATA } from '../predictors/dynamic/hybrid/Tournament.js';
import { YAGS_METADATA } from '../predictors/dynamic/hybrid/YAGS.js';
import { LOOP_METADATA } from '../predictors/dynamic/specialized/Loop.js';
import { PATH_BASED_METADATA } from '../predictors/dynamic/specialized/PathBased.js';
import { SKEWED_METADATA } from '../predictors/dynamic/specialized/Skewed.js';
import { GAG_METADATA } from '../predictors/dynamic/two-level/GAg.js';
import { GAP_METADATA } from '../predictors/dynamic/two-level/GAp.js';
import { GSELECT_METADATA } from '../predictors/dynamic/two-level/GSelect.js';
import { GSHARE_METADATA } from '../predictors/dynamic/two-level/GShare.js';
import { PAG_METADATA } from '../predictors/dynamic/two-level/PAg.js';
import { PAP_METADATA } from '../predictors/dynamic/two-level/PAp.js';
import { GEHL_METADATA } from '../predictors/neural/GEHL.js';
import { HASHED_PERCEPTRON_METADATA } from '../predictors/neural/HashedPerceptron.js';
import { LOCAL_PERCEPTRON_METADATA } from '../predictors/neural/LocalPerceptron.js';
import { O_GEHL_METADATA } from '../predictors/neural/OGEHL.js';
import { PERCEPTRON_METADATA } from '../predictors/neural/Perceptron.js';
import { MPP_METADATA } from '../predictors/neural/MPP.js';
import { PIECEWISE_LINEAR_METADATA } from '../predictors/neural/PiecewiseLinear.js';
import { ALWAYS_NOT_TAKEN_METADATA } from '../predictors/static/AlwaysNotTaken.js';
import { ALWAYS_TAKEN_METADATA } from '../predictors/static/AlwaysTaken.js';
import { BTFNT_METADATA } from '../predictors/static/BTFNT.js';
import { CFG_PROBABILITY_METADATA } from '../predictors/static/CFGProbability.js';
import { COMPILER_HINT_METADATA } from '../predictors/static/CompilerHint.js';
import { PROFILE_GUIDED_METADATA } from '../predictors/static/ProfileGuided.js';
import { OPCODE_HEURISTIC_METADATA } from '../predictors/static/OpcodeHeuristic.js';
import { STATIC_LOOP_METADATA } from '../predictors/static/StaticLoop.js';
import { L_TAGE_METADATA } from '../predictors/tage/LTAGE.js';
import { TAGE_METADATA } from '../predictors/tage/TAGE.js';
import { TAGE_SC_METADATA } from '../predictors/tage/TAGESC.js';
import { TAGE_SC_L_METADATA } from '../predictors/tage/TAGESCL.js';
import { AHEAD_PIPELINED_TAGE_METADATA, MORSL_METADATA, OFFSET_FREE_TAGE_SC_METADATA, RABT_METADATA, RUNLTS_METADATA, MPP_TAGE_METADATA } from '../predictors/research/index.js';

/** Metadata exported by the concrete predictor modules. */
const predictorMetadata: readonly PredictorMetadata[] = [
    ALWAYS_TAKEN_METADATA,
    ALWAYS_NOT_TAKEN_METADATA,
    BTFNT_METADATA,
    OPCODE_HEURISTIC_METADATA,
    STATIC_LOOP_METADATA,
    CFG_PROBABILITY_METADATA,
    COMPILER_HINT_METADATA,
    PROFILE_GUIDED_METADATA,
    ONE_BIT_BHT_METADATA,
    BIMODAL_2BIT_METADATA,
    N_BIT_COUNTER_METADATA,
    GAG_METADATA,
    GAP_METADATA,
    PAG_METADATA,
    PAP_METADATA,
    GSHARE_METADATA,
    GSELECT_METADATA,
    TOURNAMENT_METADATA,
    AGREE_METADATA,
    BI_MODE_METADATA,
    YAGS_METADATA,
    SKEWED_METADATA,
    PATH_BASED_METADATA,
    LOOP_METADATA,
    PERCEPTRON_METADATA,
    MPP_METADATA,
    LOCAL_PERCEPTRON_METADATA,
    HASHED_PERCEPTRON_METADATA,
    PIECEWISE_LINEAR_METADATA,
    GEHL_METADATA,
    O_GEHL_METADATA,
    TAGE_METADATA,
    L_TAGE_METADATA,
    TAGE_SC_METADATA,
    TAGE_SC_L_METADATA,
    MORSL_METADATA,
    RUNLTS_METADATA,
    RABT_METADATA,
    OFFSET_FREE_TAGE_SC_METADATA,
    AHEAD_PIPELINED_TAGE_METADATA,
    MPP_TAGE_METADATA,
];

const metadataById = new Map<PredictorId, PredictorMetadata>(
    predictorMetadata.map((item) => [item.id as PredictorId, item]),
);

if (predictorMetadata.length !== PREDICTOR_IDS.length || metadataById.size !== PREDICTOR_IDS.length) {
    throw new Error('Every predictor must export exactly one metadata record.');
}

/** Returns predictor metadata, optionally filtered by family or planned status. */
export function getPredictorCatalog(
    options: { readonly includePlanned?: boolean; readonly family?: PredictorFamily } = {},
): readonly PredictorMetadata[] {
    return PREDICTOR_IDS
        .map((id) => metadataById.get(id))
        .filter((item): item is PredictorMetadata => item !== undefined)
        .filter((item) => options.includePlanned === true || item.enabled)
        .filter((item) => options.family === undefined || item.family === options.family);
}

/** Looks up the metadata exported by one predictor implementation. */
export function getPredictorMetadata(id: string): PredictorMetadata | undefined {
    return metadataById.get(id as PredictorId);
}

/** Searches predictor IDs, names, descriptions and family names. */
export function searchPredictorCatalog(query: string): readonly PredictorMetadata[] {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return getPredictorCatalog({ includePlanned: true });

    return getPredictorCatalog({ includePlanned: true }).filter((item) =>
        `${item.id} ${item.displayName} ${item.description} ${item.family}`
            .toLowerCase()
            .includes(normalized),
    );
}
