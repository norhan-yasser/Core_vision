/**
 * Predictor Factory.
 *
 * Validates requested predictor IDs and configuration before constructing
 * the corresponding implementation.
 */
import type { IBranchPredictor } from '../core/interfaces/IBranchPredictor.js';
import type { PredictorConfig } from '../core/types/PredictorConfig.js';
import { AlwaysNotTaken, AlwaysTaken, BTFNT, CFGProbability, CompilerHint, OpcodeHeuristic, ProfileGuided, StaticLoop } from '../predictors/static/index.js';
import { Agree, BiMode, Bimodal2Bit, GAg, GAp, GSelect, GShare, Loop, NBitCounter, OneBitBHT, PAg, PAp, PathBased, Skewed, Tournament, YAGS } from '../predictors/dynamic/index.js';
import { GEHL, HashedPerceptron, LocalPerceptron, MPP, OGEHL, Perceptron, PiecewiseLinear } from '../predictors/neural/index.js';
import { LTAGE } from '../predictors/tage/LTAGE.js';
import { TAGE } from '../predictors/tage/TAGE.js';
import { TAGESC } from '../predictors/tage/TAGESC.js';
import { TAGESCL } from '../predictors/tage/TAGESCL.js';
import { getPredictorMetadata } from './PredictorCatalog.js';
import { MORSL, RUNLTS, RABT, OffsetFreeTAGESC, AheadPipelinedTAGE, MPPTAGE } from '../predictors/research/index.js';
import { validatePredictorConfig } from './ConfigValidation.js';

/** Error raised when a predictor ID is unknown or disabled in the catalog. */
export class UnsupportedPredictorError extends Error {
    constructor(id: string, status?: string) {
        super(`Predictor "${id}" is not available${status ? ` (status: ${status})` : ''}.`);
        this.name = 'UnsupportedPredictorError';
    }
}

/**
 * Validates options and creates a fresh predictor instance for the requested ID.
 * The returned instance starts from its documented reset state.
 */
export function createPredictor(
    id: string,
    config: PredictorConfig = {},
): IBranchPredictor {
    const metadata = getPredictorMetadata(id);
    if (!metadata || !metadata.enabled) {
        throw new UnsupportedPredictorError(id, metadata?.implementationStatus);
    }

    validatePredictorConfig(metadata, config);

    const mergedConfig = { ...metadata.defaultConfig, ...config };
    if (id === 'perceptron' && config.threshold === undefined && typeof mergedConfig.historyBits === 'number') {
        // Jiménez-Lin recommended threshold as a function of history length.
        mergedConfig.threshold = Math.floor(1.93 * mergedConfig.historyBits + 14);
    }
    const options = mergedConfig as Readonly<Record<string, unknown>>;

    switch (id) {
        case 'always-taken':
            return new AlwaysTaken();
        case 'always-not-taken':
            return new AlwaysNotTaken();
        case 'btfnt':
            return new BTFNT();
        case 'opcode-heuristic':
            return new OpcodeHeuristic();
        case 'static-loop':
            return new StaticLoop();
        case 'cfg-probability':
            return new CFGProbability();
        case 'compiler-hint':
            return new CompilerHint();
        case 'profile-guided':
            return new ProfileGuided();
        case 'one-bit-bht':
            return new OneBitBHT(options);
        case 'bimodal-2bit':
            return new Bimodal2Bit(options);
        case 'n-bit-counter':
            return new NBitCounter(options);
        case 'gag':
            return new GAg(options);
        case 'gap':
            return new GAp(options);
        case 'pag':
            return new PAg(options);
        case 'pap':
            return new PAp(options);
        case 'gshare':
            return new GShare(options);
        case 'gselect':
            return new GSelect(options);
        case 'tournament':
            return new Tournament(options);
        case 'agree':
            return new Agree(options);
        case 'bi-mode':
            return new BiMode(options);
        case 'yags':
            return new YAGS(options);
        case 'skewed':
            return new Skewed(options);
        case 'path-based':
            return new PathBased(options);
        case 'loop':
            return new Loop(options);
        case 'perceptron':
            return new Perceptron(options);
        case 'mpp':
            return new MPP(options);
        case 'local-perceptron':
            return new LocalPerceptron(options);
        case 'hashed-perceptron':
            return new HashedPerceptron(options);
        case 'piecewise-linear':
            return new PiecewiseLinear(options);
        case 'gehl':
            return new GEHL(options);
        case 'o-gehl':
            return new OGEHL(options);
        case 'tage':
            return new TAGE(options);
        case 'l-tage':
            return new LTAGE(options);
        case 'tage-sc':
            return new TAGESC(options);
        case 'tage-sc-l':
            return new TAGESCL(options);
        case 'morsl':
            return new MORSL(options);
        case 'runlts':
            return new RUNLTS(options);
        case 'rabt':
            return new RABT(options);
        case 'offset-free-tage-sc':
            return new OffsetFreeTAGESC(options);
        case 'ahead-pipelined-tage':
            return new AheadPipelinedTAGE(options);
        case 'mpp-tage':
            return new MPPTAGE(options);
        default:
            throw new UnsupportedPredictorError(id, metadata.implementationStatus);
    }
}
