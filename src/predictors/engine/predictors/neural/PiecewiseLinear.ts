/**
 * Piecewise Linear Branch Prediction — Jimenez, ISCA 2005.
 *
 * This implementation follows the paper's practical W-array organization at
 * the branch-direction abstraction: W[pcIndex, pathAddressIndex, position].
 * The address-history (GA) and direction-history (GHR) arrays are checkpointed
 * speculatively. The ahead-pipelined SR/R shift matrices are intentionally not
 * modeled; their absence affects hardware timing, not the idealized prediction
 * and training equations implemented here.
 */

import type { BranchInfo } from '../../core/types/BranchInfo.js';
import type { PendingPredictionContext } from '../../core/base/AbstractBranchPredictor.js';
import type { PredictorRecovery } from '../../core/types/PredictorRecovery.js';
import { GlobalHistoryPredictor } from '../dynamic/base/GlobalHistoryPredictor.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { PredictorInputEvent } from '../../core/types/PredictorInput.js';
import type { IResearchInputPredictor } from '../../core/interfaces/IResearchInputPredictor.js';
import { validateConfigNumber } from '../../utils/Validation.js';

const MAX_WEIGHT_ENTRIES = 16 * 1024 * 1024;

function wordAddress(pc: number): number {
  return (pc >>> 2) >>> 0;
}

function clampSignedByte(value: number): number {
  return Math.max(-128, Math.min(127, value));
}

export const PIECEWISE_LINEAR_METADATA: PredictorMetadata = {
  id: 'piecewise-linear',
  displayName: 'Piecewise Linear',
  family: 'neural',
  description: 'Jimenez piecewise-linear branch predictor with per-branch, per-path-position weights and speculative path/outcome history.',
  implementationStatus: 'complete',
  researchFidelity: 'paper-algorithm-faithful',
  paperReference: 'Daniel A. Jiménez, Piecewise Linear Branch Prediction, ISCA 2005, DOI: 10.1145/1080695.1070002.',
  paper: {
    title: 'Piecewise Linear Branch Prediction',
    authors: ['Daniel A. Jiménez'],
    venue: 'Proceedings of the 32nd Annual International Symposium on Computer Architecture (ISCA)',
    year: 2005,
    doi: '10.1145/1080695.1070002',
    url: 'https://pages.cs.wisc.edu/~isca2005/papers/06B-02.PDF',
    version: 'Practical bounded W-array organization; ahead-pipelined partial-sum hardware is outside this software model',
  },
  researchEvidence: [
    {
      sourceKind: 'published-paper',
      result: 'algorithm-level-match',
      url: 'https://pages.cs.wisc.edu/~isca2005/papers/06B-02.PDF',
      details: 'Implements the paper prediction/training equations: a theoretical bias W[B,0,0] and, in the practical bounded array, bias W[B mod n,B mod m,0], then one weight W[B mod n,GA[i] mod m,i] for each of the h prior branch addresses; add or subtract according to GHR[i]; predict Taken for output >= 0; train when |output| < theta or on a mistake; update bias by outcome and each path weight according to whether GHR[i] equals the outcome. The practical bounded model uses n×m×(h+1) signed-byte weights and theta = ceil(2.14(h+1)+20.58).',
    },
    {
      sourceKind: 'author-implementation',
      result: 'not-compared',
      url: 'https://pages.cs.wisc.edu/~isca2005/papers/06B-02.PDF',
      details: 'No executable author/reference implementation or event-by-event differential comparison has been used. The ahead-pipelined SR/R shift matrices, hardware timing and microarchitectural latency are not modeled.',
    },
  ],
  enabled: true,
  defaultConfig: {
    tableSize: 128,
    pathTableSize: 128,
    historyBits: 32,
  },
  configSchema: [
    {
      key: 'tableSize',
      label: 'Branch-address rows (n)',
      description: 'Power-of-two first dimension of the bounded W array.',
      type: 'number',
      defaultValue: 128,
      minimum: 2,
      maximum: 1024,
      integer: true,
    },
    {
      key: 'pathTableSize',
      label: 'Path-address columns (m)',
      description: 'Power-of-two second dimension used to fold each path branch address.',
      type: 'number',
      defaultValue: 128,
      minimum: 2,
      maximum: 4096,
      integer: true,
    },
    {
      key: 'historyBits',
      label: 'History length (h)',
      description: 'Number of prior branch outcomes and aligned path addresses used by the predictor.',
      type: 'number',
      defaultValue: 32,
      minimum: 1,
      maximum: 128,
      integer: true,
    },
    {
      key: 'threshold',
      label: 'Training threshold (theta)',
      description: 'Optional integer override; default is ceil(2.14 × (h + 1) + 20.58) from the paper.',
      type: 'number',
      minimum: 1,
      maximum: 65536,
      integer: true,
    },
  ],
  capabilities: ['direction-prediction', 'global-history', 'path-history', 'dynamic-id', 'reset', 'statistics', 'speculative-recovery'],
  requiredStaticMetadata: [],
  optionalInputs: ['unconditional-branch-outcome', 'path-history'],
  limitations: [
    'The software implementation uses the practical n×m×(h+1) bounded W-array, but computes the full dot product directly rather than simulating the paper’s ahead-pipelined SR/R shift matrices.',
    'MIPS32 byte PCs are converted to word addresses before indexing. Non-conditional control transfers enrich GA/GHR only when the host sends them as committed unconditional-branch events; if absent, the predictor uses the conditional-branch path it observes itself.',
    'The default n=128, m=128 and h=32 are a software profile, not the paper’s 256-KiB hardware configuration. Weight values use the paper’s signed 8-bit saturation range [-128,127].',
    'No event-by-event differential comparison against an author/reference executable has been performed.',
  ],
};

interface PiecewiseLinearState {
  readonly pcIndex: number;
  readonly currentPathIndex: number;
  readonly historySnapshot: bigint;
  readonly addressHistorySnapshot: readonly number[];
  readonly score: number;
  readonly wordPc: number;
}

export class PiecewiseLinear extends GlobalHistoryPredictor implements IResearchInputPredictor {
  private readonly pathTableSize: number;
  private readonly historyLength: number;
  private readonly threshold: number;
  private readonly weights: Int8Array;
  private addressHistory: number[] = [];

  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(PIECEWISE_LINEAR_METADATA, config);
    this.pathTableSize = validateConfigNumber(config, 'pathTableSize', 128, 2, 4096);
    if ((this.pathTableSize & (this.pathTableSize - 1)) !== 0) {
      throw new RangeError('pathTableSize must be a power of two.');
    }
    this.historyLength = this.history.bits;
    const weightEntries = this.tableSize * this.pathTableSize * (this.historyLength + 1);
    if (!Number.isSafeInteger(weightEntries) || weightEntries > MAX_WEIGHT_ENTRIES) {
      throw new RangeError(`Piecewise Linear configuration exceeds the ${MAX_WEIGHT_ENTRIES.toLocaleString()}-weight storage limit.`);
    }
    const defaultThreshold = Math.ceil(2.14 * (this.historyLength + 1) + 20.58);
    this.threshold = config.threshold === undefined
      ? defaultThreshold
      : validateConfigNumber(config, 'threshold', defaultThreshold, 1, 65536);
    this.weights = new Int8Array(weightEntries);
  }

  /**
   * Optional committed non-conditional branch events extend both GA and GHR.
   * Wrong-path events are ignored; callers should not duplicate an event that
   * is already represented by a conditional BranchInfo prediction.
   */
  override consumeInput(event: PredictorInputEvent): void {
    if ((event.kind !== 'unconditional-branch' && event.kind !== 'control-flow') || event.committedPath === false) return;
    const address = wordAddress(event.pc);
    this.addressHistory = [address, ...this.addressHistory].slice(0, this.historyLength);
    this.history.push(true);
  }

  private weightOffset(pcIndex: number, pathIndex: number, position: number): number {
    return ((pcIndex * this.pathTableSize + pathIndex) * (this.historyLength + 1)) + position;
  }

  protected predictCore(branch: BranchInfo, history: bigint) {
    const wordPc = wordAddress(branch.pc);
    const pcIndex = wordPc % this.tableSize;
    const currentPathIndex = wordPc % this.pathTableSize;
    const addressHistorySnapshot = this.addressHistory.slice(0, this.historyLength);
    // In the paper's practical bounded n×m×(h+1) W array, the bias cell
    // is W[B mod n, B mod m, 0] (the ideal unbounded notation is W[B,0,0]).
    let score = this.weights[this.weightOffset(pcIndex, currentPathIndex, 0)]!;
    const selectedWeights: number[] = [score];
    const pathIndices: number[] = [currentPathIndex];
    const historyBits: boolean[] = [];

    for (let position = 1; position <= this.historyLength; position++) {
      const previousAddress = addressHistorySnapshot[position - 1] ?? 0;
      const pathIndex = previousAddress % this.pathTableSize;
      const taken = ((history >> BigInt(position - 1)) & 1n) !== 0n;
      const weight = this.weights[this.weightOffset(pcIndex, pathIndex, position)]!;
      score += taken ? weight : -weight;
      selectedWeights.push(weight);
      pathIndices.push(pathIndex);
      historyBits.push(taken);
    }

    const state: PiecewiseLinearState = {
      pcIndex,
      currentPathIndex,
      historySnapshot: history,
      addressHistorySnapshot,
      score,
      wordPc,
    };

    // The current branch enters the speculative path for younger predictions.
    this.addressHistory = [wordPc, ...addressHistorySnapshot].slice(0, this.historyLength);

    return {
      taken: score >= 0,
      confidence: Math.min(1, Math.abs(score) / (this.threshold * 2)),
      state,
      debugInfo: {
        algorithm: 'Jimenez-Piecewise-Linear',
        branchIndex: pcIndex,
        currentPathIndex,
        pathIndices,
        selectedWeights,
        historyBits,
        weightedSum: score,
        threshold: this.threshold,
        historyLength: this.historyLength,
        pathHistoryAvailable: addressHistorySnapshot.length,
        storageWeightEntries: this.weights.length,
        storageBytes: this.weights.byteLength,
      },
    };
  }

  protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
    const state = context.state as PiecewiseLinearState;
    const actual = resolution.actualTaken;
    const predicted = state.score >= 0;
    if (predicted === actual && Math.abs(state.score) >= this.threshold) return;

    const biasOffset = this.weightOffset(state.pcIndex, state.currentPathIndex, 0);
    this.weights[biasOffset] = clampSignedByte(this.weights[biasOffset]! + (actual ? 1 : -1));

    for (let position = 1; position <= this.historyLength; position++) {
      const previousAddress = state.addressHistorySnapshot[position - 1] ?? 0;
      const pathIndex = previousAddress % this.pathTableSize;
      const previousTaken = ((state.historySnapshot >> BigInt(position - 1)) & 1n) !== 0n;
      const delta = previousTaken === actual ? 1 : -1;
      const offset = this.weightOffset(state.pcIndex, pathIndex, position);
      this.weights[offset] = clampSignedByte(this.weights[offset]! + delta);
    }
  }

  protected override recoverCore(context: PendingPredictionContext, _recovery: PredictorRecovery): void {
    const state = context.state as PiecewiseLinearState;
    this.addressHistory = [state.wordPc, ...state.addressHistorySnapshot].slice(0, this.historyLength);
  }

  protected override resetCore(): void {
    this.weights.fill(0);
    this.addressHistory = [];
  }
}
