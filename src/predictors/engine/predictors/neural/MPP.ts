/**
 * Multiperspective Perceptron (MPP) — Jiménez, CBP-6 2025 submission 53.
 *
 * This is a TypeScript port of the MPP core in submission_53-Jimenez.zip:
 * - exact tuned_spv[33] feature specification;
 * - author hash functions and 6-bit weight transfer function;
 * - 192-KiB CBP system-budget-derived weight-table geometry;
 * - author history encoders (local, acyclic, TAGE, modulo, global/path,
 *   recency position, IMLI, blurry path and backward path);
 * - 6-bit signed weights with -32 as the uninitialized sentinel;
 * - alpha/theta training and speculative-update correction semantics.
 *
 * The submission's Bloom filters, TAGE-SC-L implementation and 24-state
 * combiner live in combine.h / cbp2016_tage_sc_l.h, not mpp.h. They are not
 * folded into this MPP-core ID. The TAGE feature is supplied through the
 * typed `branch-prediction-context` input when the host has a TAGE-SC-L result.
 */
import {
  AbstractBranchPredictor,
  type PendingPredictionContext,
} from '../../core/base/AbstractBranchPredictor.js';
import type { IResearchInputPredictor } from '../../core/interfaces/IResearchInputPredictor.js';
import type { BranchInfo } from '../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import type { PredictorConfig } from '../../core/types/PredictorConfig.js';
import type { PredictorInputEvent, UnconditionalTransferKind } from '../../core/types/PredictorInput.js';
import { getMips32FallThroughAddress } from '../../core/types/BranchInfo.js';
import { validateConfigNumber } from '../../utils/Validation.js';

const UINT64_MASK = 0xffff_ffff_ffff_ffffn;
const UINT32_MASK = 0xffff_ffff;
const LOCAL_HISTORY_BITS = 34;
const LOCAL_HISTORY_ENTRIES = 1280;
const GLOBAL_HISTORY_BITS = 42;
const GLOBAL_HISTORY_WORD_BITS = 64;
const PATH_HISTORY_LENGTH = 27;
const BACK_PATH_HISTORY_LENGTH = 22; // tuned_spv[33] reads only the newest 22 entries
const RECENCY_DEPTH = 56;
const BLOCK_SIZE = 30;
const THETA_MIN = 10;
const THETA_MAX = 216;
const INITIAL_THETA = 11;
const ALPHA = 0.3;
const PC_HASH_FACTOR = 10;
const LOCAL_HASH_FACTOR = 31;
const PC_BIT = 3;
const HASH_TAKEN_BIT = 2;
const HASH_TAKEN = true;
const RECORD_FILTERED_MASK = 191;
const NONCONDITIONAL_HASH_FLAGS = 208;
const NONCONDITIONAL_HASH_BITS = 3;
const CBP_SYSTEM_BUDGET_BITS = 192 * 1024 * 8;

const TRANSFER = [
  -255, -217, -192, -171, -155, -142, -130, -120, -110, -102, -94, -87, -81, -74, -68, -62,
  -56, -50, -46, -41, -37, -34, -30, -27, -24, -20, -17, -14, -11, -8, -5, 2,
  5, 8, 11, 14, 17, 20, 24, 27, 30, 34, 37, 41, 46, 50, 56, 62,
  68, 74, 81, 87, 94, 102, 110, 120, 130, 142, 155, 171, 192, 217, 255,
] as const;

interface FeatureSpec {
  readonly type: 'LOCAL' | 'ACYCLIC' | 'TAGE' | 'MODHIST' | 'GHISTPATH' | 'GHISTMODPATH'
    | 'RECENCYPOS' | 'IMLI' | 'MODPATH' | 'BLURRYPATH' | 'RECENCY' | 'BACKPATH';
  readonly p1: number;
  readonly p2: number;
  readonly p3: number;
  readonly p4: number;
  readonly xorFlags: number;
}

/** Exact tuned_spv[33] array from my_cond_branch_predictor.h. */
const TUNED_FEATURES: readonly FeatureSpec[] = Object.freeze([
  { type: 'LOCAL',       p1: 23, p2: 27, p3: 0,  p4: 0, xorFlags: 16 },
  { type: 'ACYCLIC',     p1: 10, p2: -1, p3: -1, p4: -1, xorFlags: 0 },
  { type: 'TAGE',        p1: 11, p2: 9,  p3: 0,  p4: 0, xorFlags: 8 },
  { type: 'MODHIST',     p1: 5,  p2: 17, p3: -1, p4: -1, xorFlags: 8 },
  { type: 'ACYCLIC',     p1: 9,  p2: -1, p3: -1, p4: -1, xorFlags: 0 },
  { type: 'LOCAL',       p1: 3,  p2: 34, p3: 0,  p4: 0, xorFlags: 8 },
  { type: 'LOCAL',       p1: 0,  p2: 13, p3: 0,  p4: 0, xorFlags: 0 },
  { type: 'GHISTPATH',   p1: 1,  p2: 16, p3: 0,  p4: 0, xorFlags: 16 },
  { type: 'GHISTMODPATH',p1: 4,  p2: 8,  p3: 5,  p4: -1, xorFlags: 8 },
  { type: 'GHISTMODPATH',p1: 5,  p2: 5,  p3: 2,  p4: -1, xorFlags: 16 },
  { type: 'RECENCYPOS',  p1: 56, p2: 0,  p3: -1, p4: -1, xorFlags: 0 },
  { type: 'LOCAL',       p1: 10, p2: 32, p3: 0,  p4: 0, xorFlags: 0 },
  { type: 'GHISTPATH',   p1: 29, p2: 41, p3: 8,  p4: 6, xorFlags: 0 },
  { type: 'GHISTPATH',   p1: 1,  p2: 22, p3: 6,  p4: 8, xorFlags: 16 },
  { type: 'IMLI',        p1: 4,  p2: -1, p3: -1, p4: -1, xorFlags: 16 },
  { type: 'LOCAL',       p1: 0,  p2: 9,  p3: 0,  p4: 0, xorFlags: 0 },
  { type: 'GHISTMODPATH',p1: 2,  p2: 16, p3: 6,  p4: -1, xorFlags: 0 },
  { type: 'LOCAL',       p1: 0,  p2: 20, p3: 0,  p4: 0, xorFlags: 8 },
  { type: 'GHISTPATH',   p1: 0,  p2: 9,  p3: 3,  p4: 0, xorFlags: 8 },
  { type: 'GHISTMODPATH',p1: 0,  p2: 19, p3: 5,  p4: -1, xorFlags: 16 },
  { type: 'MODPATH',     p1: 1,  p2: 20, p3: 1,  p4: -1, xorFlags: 8 },
  { type: 'MODHIST',     p1: 3,  p2: 22, p3: -1, p4: -1, xorFlags: 0 },
  { type: 'GHISTMODPATH',p1: 1,  p2: 7,  p3: 1,  p4: -1, xorFlags: 8 },
  { type: 'LOCAL',       p1: 0,  p2: 1,  p3: 0,  p4: 0, xorFlags: 0 },
  { type: 'MODPATH',     p1: 3,  p2: 9,  p3: 4,  p4: -1, xorFlags: 8 },
  { type: 'GHISTMODPATH',p1: 3,  p2: 14, p3: 6,  p4: -1, xorFlags: 16 },
  { type: 'BLURRYPATH',  p1: 11, p2: 9,  p3: 2,  p4: -1, xorFlags: 8 },
  { type: 'RECENCY',     p1: 10, p2: 1,  p3: -1, p4: -1, xorFlags: 8 },
  { type: 'LOCAL',       p1: 0,  p2: 5,  p3: 0,  p4: 0, xorFlags: 8 },
  { type: 'GHISTPATH',   p1: 22, p2: 33, p3: 6,  p4: 8, xorFlags: 16 },
  { type: 'MODPATH',     p1: 1,  p2: 26, p3: 3,  p4: -1, xorFlags: 8 },
  { type: 'GHISTMODPATH',p1: 5,  p2: 14, p3: 1,  p4: -1, xorFlags: 8 },
  { type: 'BACKPATH',    p1: 22, p2: 6,  p3: 0,  p4: 0, xorFlags: 8 },
]);

const MOD_HISTORY_LENGTHS = Object.freeze([20, 8, 17, 23, 9, 18, 0, 0, 0, 0]);
const MOD_PATH_LENGTHS = Object.freeze([20, 27, 17, 15, 9, 15, 0, 0, 0, 0]);

const PAPER_TABLE_SIZES = Object.freeze([2048, ...Array<number>(32).fill(4096)]);

interface TAGEContext {
  readonly prediction: boolean;
  /** Source confidence classes: 0=none, 1=low, 2=medium, 3=high. */
  readonly confidenceClass: 0 | 1 | 2 | 3;
}

interface MPPTrainingContext {
  readonly overallPrediction: boolean;
  /** One-sided Bloom-filter decision captured by the author's spec_update callback. */
  readonly filtered: boolean;
  /** combine.h speculative-update throttle at spec_update time. */
  readonly speculativeUpdateEnabled: boolean;
  /** combine.h do_train result after the resolved outcome is inserted into the Bloom filters. */
  readonly resolutionTrainingAllowed: boolean;
  /** combine.h speculative-update throttle after resolution-time low-confidence accounting. */
  readonly resolutionSpeculativeUpdateEnabled: boolean;
}

export interface MPPHistoryUpdatePhaseContext {
  readonly overallPrediction: boolean;
  readonly filtered: boolean;
  readonly speculativeUpdateEnabled: boolean;
}

export interface MPPResolutionUpdatePhaseContext {
  readonly resolutionTrainingAllowed: boolean;
  readonly resolutionSpeculativeUpdateEnabled: boolean;
}

interface MPPStagedResolution {
  readonly overallPrediction: boolean;
  readonly speculativeUpdateApplied: boolean;
}

interface MPPToken {
  readonly pc: number;
  readonly pc2: number;
  readonly hpc: number;
  readonly indices: readonly number[];
  readonly selectedWeights: readonly number[];
  readonly score: number;
  readonly rawPrediction: boolean;
  readonly tageContext: TAGEContext;
  readonly dynamicId: string;
}

interface MPPConfiguration {
  readonly theta: number;
  readonly alpha: number;
  readonly speculativeUpdate: boolean;
}


/** Mutable MPP tables and path histories captured at one branch's history callback. */
export interface MPPRecoveryStateSnapshot {
  readonly weights: readonly Int8Array[];
  readonly theta: number;
  readonly globalHistory: bigint;
  readonly backwardGlobalHistory: bigint;
  readonly localHistories: BigUint64Array;
  readonly acyclicHistories: readonly Uint8Array[];
  readonly modHistories: readonly Uint8Array[];
  readonly modPathHistories: readonly Uint16Array[];
  readonly pathHistory: Uint16Array;
  readonly backwardPathHistory: Uint16Array;
  readonly recencyStack: Uint16Array;
  readonly blurryPathHistories: readonly Uint32Array[];
  readonly imliCounters: readonly [number, number, number, number];
  readonly tageContexts: readonly (readonly [string, TAGEContext])[];
  readonly trainingContexts: readonly (readonly [string, MPPTrainingContext])[];
  readonly stagedResolutions: readonly (readonly [string, MPPStagedResolution])[];
  readonly lastInputSequence: number;
  readonly lastTrainingUpdated: boolean;
  readonly lastSpeculativeUpdateApplied: boolean;
  readonly lastOverallPrediction: boolean;
}

class MPPStateDigest {
  private value = 14695981039346656037n;

  byte(input: number): void {
    this.value ^= BigInt(input & 0xff);
    this.value = BigInt.asUintN(64, this.value * 1099511628211n);
  }

  u32(input: number): void {
    const value = input >>> 0;
    this.byte(value); this.byte(value >>> 8); this.byte(value >>> 16); this.byte(value >>> 24);
  }

  i32(input: number): void { this.u32(input | 0); }

  u64(input: bigint): void {
    let value = BigInt.asUintN(64, input);
    for (let index = 0; index < 8; index += 1) {
      this.byte(Number(value & 0xffn));
      value >>= 8n;
    }
  }

  hex(): string { return this.value.toString(16).padStart(16, '0'); }
}

function u64(value: bigint): bigint {
  return value & UINT64_MASK;
}

/** Exact 64-bit hash1 from mpp/hash.h; arithmetic wraps modulo 2^64. */
function hash1(input: bigint): bigint {
  let hash = u64(input);
  hash ^= hash >> 33n;
  hash = u64(hash * 0x3212cff2061efb23n);
  hash ^= hash >> 33n;
  hash = u64(hash * 0x76c486e740078a83n);
  hash ^= hash >> 33n;
  return u64(hash);
}

/** Exact 64-bit hash2 from mpp/hash.h; arithmetic wraps modulo 2^64. */
function hash2(input: bigint): bigint {
  let hash = u64(input);
  hash ^= hash >> 33n;
  hash = u64(hash * 0x55497a8558972cbbn);
  hash ^= hash >> 33n;
  hash = u64(hash * 0x3f42f3af0746f5ffn);
  hash ^= hash >> 33n;
  return u64(hash);
}

/** Kirsch–Mitzenmacher double hash used by the author's MPP core. */
function authorHash(input: bigint, multiplier: number): bigint {
  return u64(hash2(input) * BigInt(multiplier) + hash1(input));
}

function pcWord(pc: number): number {
  return ((pc >>> 2) & 0xffff) >>> 0;
}

function pcHistoryHash(pc: number): number {
  return Number(authorHash(BigInt(pc >>> 0), PC_HASH_FACTOR) & 0xffffn);
}

function localHistoryIndex(pc: number): number {
  return Number(authorHash(BigInt(pc >>> 0), LOCAL_HASH_FACTOR) % BigInt(LOCAL_HISTORY_ENTRIES));
}

/** Extract [start,end) bits using the little-endian word order of the C++ source. */
function extractHistoryBits(history: bigint, start: number, end: number): bigint {
  if (start < 0 || end < 0 || start >= end) return 0n;
  const width = end - start;
  const mask = (1n << BigInt(width)) - 1n;
  return (history >> BigInt(start)) & mask;
}

/** Exact fold_hist(): sum non-overlapping blocks, rather than XOR-folding them. */
function foldHistory(history: bigint, start: number, endInclusive: number, blockBits = BLOCK_SIZE): bigint {
  if (start > endInclusive || start < 0 || endInclusive < 0) return 0n;
  const endExclusive = endInclusive + 1;
  let folded = 0n;
  if (endExclusive - start < blockBits) return extractHistoryBits(history, start, endExclusive);
  const lastFullStart = endExclusive - blockBits;
  let cursor = start;
  while (cursor < lastFullStart) {
    folded = u64(folded + extractHistoryBits(history, cursor, cursor + blockBits));
    cursor += blockBits;
  }
  if (cursor < endExclusive) folded = u64(folded + extractHistoryBits(history, cursor, endExclusive));
  return folded;
}

function shiftRegister(value: bigint, bit: boolean, length: number): bigint {
  return ((value << 1n) | (bit ? 1n : 0n)) & ((1n << BigInt(length)) - 1n);
}

function shiftedPath(values: Uint16Array, depth: number, shift: number): bigint {
  let result = 0n;
  for (let index = 0; index < depth; index++) {
    result = u64((result << BigInt(shift)) + BigInt(values[index] ?? 0));
  }
  return result;
}

function shiftArray<T extends Uint8Array | Uint16Array | Uint32Array>(values: T, activeLength: number): void {
  for (let index = Math.min(activeLength, values.length) - 1; index > 0; index--) {
    values[index] = values[index - 1] ?? 0;
  }
}

function deriveTableSizes(): readonly number[] {
  // The CBP submission budgets MPP weights only after reserving the TAGE-SC-L,
  // Bloom-filter, combiner, history and in-flight state in the 192-KiB design.
  const nonWeightBits = 46_843 + 65_536 * 8 + 2 * 3 * (1 << 15) + 24 * 64 * 3 + 32 + 850 + 900;
  const totalEntries = Math.floor((CBP_SYSTEM_BUDGET_BITS - nonWeightBits) / 6);
  let bestSizes: number[] | undefined;
  let bestRemainder = Number.POSITIVE_INFINITY;
  for (let exponent = 6; exponent < 20; exponent++) {
    const small = 2 ** exponent;
    const large = small * 2;
    for (let smallCount = 0; smallCount < TUNED_FEATURES.length; smallCount++) {
      const sizes = Array.from({ length: TUNED_FEATURES.length }, (_, index) => index < smallCount ? small : large);
      const used = sizes.reduce((sum, value) => sum + value, 0);
      const remainder = totalEntries - used;
      if (remainder >= 0 && remainder < bestRemainder) {
        bestRemainder = remainder;
        bestSizes = sizes;
      }
    }
  }
  if (!bestSizes) throw new Error('Unable to allocate the author MPP tables within the CBP-2025 budget.');
  return Object.freeze(bestSizes);
}

const TABLE_SIZES = deriveTableSizes();

function mapConfidence(level: 'none' | 'low' | 'medium' | 'high'): 0 | 1 | 2 | 3 {
  switch (level) {
    case 'low': return 1;
    case 'medium': return 2;
    case 'high': return 3;
    default: return 0;
  }
}

export const MPP_METADATA: PredictorMetadata = {
  id: 'mpp',
  displayName: 'Multiperspective Perceptron',
  family: 'neural',
  description: 'CBP-6 2025 Jiménez MPP core: the exact 33 tuned perspectives, author hashes, 6-bit transfer table, 192-KiB-derived bank geometry, multi-source histories and speculative theta/weight correction.',
  implementationStatus: 'complete',
  researchFidelity: 'paper-algorithm-faithful',
  researchEvidence: [
    {
      sourceKind: 'author-implementation',
      result: 'algorithm-level-match',
      url: 'https://ericrotenberg.wordpress.ncsu.edu/files/2025/06/cbp2025-final53-Jimenez.pdf',
      revision: 'submission_53-Jimenez.zip (user-provided archive; mpp/mpp.h and my_cond_branch_predictor.h)',
      details: 'Ported the author MPP core and exact tuned_spv[33] configuration. The C++ source was compiled in an isolated reference harness; exact table geometry, feature indexes, raw scores, and serial update sequences are regression-tested against generated reference vectors. TAGE-SC-L and combine.h remain separate components and are not falsely represented as part of this MPP core ID.',
    },
    {
      sourceKind: 'published-paper',
      result: 'matches',
      url: 'https://ericrotenberg.wordpress.ncsu.edu/files/2025/06/cbp2025-final53-Jimenez.pdf',
      details: 'Implements the CBP-6 2025 MPP feature array and learning mechanism at the published algorithm/configuration level. No CBP benchmark MPKI or full combined TAGE-SC-L result is claimed.',
    },
  ],
  enabled: true,
  defaultConfig: { theta: INITIAL_THETA, alpha: ALPHA, speculativeUpdate: true },
  configSchema: [
    { key: 'theta', label: 'Initial theta', description: 'Author CBP-2025 MPP training-threshold starting value.', type: 'number', defaultValue: INITIAL_THETA, minimum: THETA_MIN, maximum: THETA_MAX, integer: true },
    { key: 'alpha', label: 'Training scale', description: 'Author CBP-2025 confidence scaling factor for selective training.', type: 'number', defaultValue: ALPHA, minimum: 0.01, maximum: 2, integer: false },
    { key: 'speculativeUpdate', label: 'Speculative weight updates', description: 'Enable the author prediction-based training followed by resolution correction. Disable to use actual-outcome non-speculative training.', type: 'boolean', defaultValue: true },
  ],
  capabilities: [
    'multiperspective-perceptron', 'author-tuned-33-perspectives', 'author-64bit-hashing',
    'acyclic-history', 'modulo-history', 'modulo-path-history', 'local-history',
    'global-history', 'path-history', 'backward-path-history', 'backward-global-history',
    'blurry-path-history', 'recency-history', 'recency-position', 'imli-history',
    'tage-confidence-perspective', 'speculative-weight-training', 'adaptive-theta',
    'external-combiner-training-direction', 'external-one-sided-filter-gate',
    'speculative-recovery',
  ],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-opcode', 'branch-target', 'branch-outcome'],
  optionalInputs: ['unconditional-branch-outcome', 'tage-context', 'mpp-training-context'],
  limitations: [
    'The MPP core is ported separately from the outer combine.h layer. The two 3 × 2^15-bit one-sided Bloom filters, 5-outcome cold-start chooser, 24-state TAGE-SC-L combiner and low-confidence in-flight throttle are therefore not part of this mpp ID; those mechanisms belong to the MPP-TAGE combined predictor.',
    'The tuned TAGE perspective requires a `branch-prediction-context` event for a full CBP-2025 replay. If that optional event is absent, the TAGE feature uses the author-defined neutral context (TAGE prediction Not Taken, confidence class none).',
    'For an integrated MPP/TAGE-SC-L combiner replay, supply `mpp-training-context` after the combiner has selected its overall direction. If absent, standalone MPP uses its own perceptron direction. The optional `filtered` flag represents the outer combine.h one-sided filters; the Bloom filters themselves are intentionally not embedded in this core predictor.',
    'This is a TypeScript algorithm/configuration port with C++ author-source differential vectors. It does not claim reproducing the full CBP-2025 simulator, TAGE-SC-L state machine, benchmark score, latency, energy or complete physical hardware layout.',
  ],
  paperReference: 'Daniel A. Jiménez, Multiperspective Perceptron Predictor, CBP-6 2025, submission 53.',
  paper: {
    title: 'Multiperspective Perceptron Predictor',
    authors: ['Daniel A. Jiménez'],
    venue: '6th Championship Branch Prediction (CBP-6), co-located with ISCA 2025',
    year: 2025,
    url: 'https://ericrotenberg.wordpress.ncsu.edu/files/2025/06/cbp2025-final53-Jimenez.pdf',
    artifactUrl: 'https://ericrotenberg.wordpress.ncsu.edu/files/2025/06/cbp2025-final53-Jimenez.pdf',
    version: 'CBP-2025 submission 53; exact tuned_spv[33] MPP core configuration',
  },
};

export class MPP extends AbstractBranchPredictor implements IResearchInputPredictor {
  private readonly alpha: number;
  private readonly speculativeUpdate: boolean;
  private readonly initialTheta: number;
  private theta: number;
  private readonly weights: Int8Array[];

  private globalHistory = 0n;
  private backwardGlobalHistory = 0n;
  private readonly localHistories = new BigUint64Array(LOCAL_HISTORY_ENTRIES);
  private readonly acyclicHistories = Array.from({ length: 20 }, () => new Uint8Array(32));
  private readonly modHistories = Array.from({ length: 10 }, () => new Uint8Array(512));
  private readonly modPathHistories = Array.from({ length: 10 }, () => new Uint16Array(512));
  private readonly pathHistory = new Uint16Array(PATH_HISTORY_LENGTH);
  private readonly backwardPathHistory = new Uint16Array(BACK_PATH_HISTORY_LENGTH);
  private readonly recencyStack = new Uint16Array(RECENCY_DEPTH);
  private readonly blurryPathHistories = Array.from({ length: 16 }, () => new Uint32Array(16));
  private imliCounter1 = 0;
  private imliCounter2 = 0;
  private imliCounter3 = 0;
  private imliCounter4 = 0;
  private readonly tageContexts = new Map<string, TAGEContext>();
  private readonly trainingContexts = new Map<string, MPPTrainingContext>();
  private readonly stagedResolutions = new Map<string, MPPStagedResolution>();
  private lastInputSequence = -1;
  private lastTrainingUpdated = false;
  private lastSpeculativeUpdateApplied = false;
  private lastOverallPrediction = true;

  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(MPP_METADATA);
    this.initialTheta = validateConfigNumber(config, 'theta', INITIAL_THETA, THETA_MIN, THETA_MAX);
    const alpha = config.alpha ?? ALPHA;
    if (typeof alpha !== 'number' || !Number.isFinite(alpha) || alpha <= 0 || alpha > 2) {
      throw new RangeError('MPP alpha must be a finite number in (0, 2].');
    }
    this.alpha = alpha;
    if (config.speculativeUpdate !== undefined && typeof config.speculativeUpdate !== 'boolean') {
      throw new TypeError('MPP speculativeUpdate must be a boolean.');
    }
    this.speculativeUpdate = config.speculativeUpdate ?? true;
    this.theta = this.initialTheta;
    this.weights = TABLE_SIZES.map((size) => {
      const table = new Int8Array(size);
      table.fill(-32);
      return table;
    });
  }

  /**
   * Supply the TAGE-SC-L signal used by tuned perspective #2. The exact CBP
   * confidence classes map to the author's Low/Medium/High bits (4/8/16).
   */
  consumeInput(event: PredictorInputEvent): void {
    if (event.sequence <= this.lastInputSequence) {
      throw new Error(`MPP input events must have increasing sequence numbers; received ${event.sequence} after ${this.lastInputSequence}.`);
    }
    this.lastInputSequence = event.sequence;

    if (event.kind === 'branch-prediction-context') {
      this.tageContexts.delete(event.dynamicId);
      this.tageContexts.set(event.dynamicId, {
        prediction: event.tagePrediction,
        confidenceClass: mapConfidence(event.tageConfidence),
      });
      while (this.tageContexts.size > 2048) {
        const oldest = this.tageContexts.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        this.tageContexts.delete(oldest);
      }
      return;
    }

    if (event.kind === 'mpp-training-context') {
      this.trainingContexts.delete(event.dynamicId);
      this.trainingContexts.set(event.dynamicId, {
        overallPrediction: event.overallPrediction,
        filtered: event.filtered ?? false,
        speculativeUpdateEnabled: event.speculativeUpdateEnabled ?? this.speculativeUpdate,
        resolutionTrainingAllowed: event.resolutionTrainingAllowed ?? !(event.filtered ?? false),
        resolutionSpeculativeUpdateEnabled: event.resolutionSpeculativeUpdateEnabled ?? this.speculativeUpdate,
      });
      while (this.trainingContexts.size > 2048) {
        const oldest = this.trainingContexts.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        this.trainingContexts.delete(oldest);
      }
      return;
    }

    if (event.kind === 'unconditional-branch' && event.committedPath !== false) {
      this.recordNonconditionalBranch(
        event.pc,
        event.targetAddress,
        event.transferKind ?? this.inferTransferKind(event.opcode),
      );
      return;
    }

    if (event.kind === 'control-flow' && event.committedPath !== false) {
      const kind = event.transferKind
        ?? (event.operation === 'return' ? 'return'
          : event.operation === 'indirect-jump' ? 'indirect-jump'
            : 'direct-call');
      this.recordNonconditionalBranch(event.pc, event.targetAddress, kind);
    }
  }

  /** Lookup uses the pre-branch MPP history; this author design advances its histories at resolution. */
  predict(branch: BranchInfo) {
    this.validatePredictionRequest(branch);
    const token = this.computePrediction(branch);
    return this.issuePrediction(branch, token.rawPrediction, {
      confidence: Math.min(1, Math.abs(token.score) / (TUNED_FEATURES.length * 255)),
      state: token,
      debugInfo: {
        algorithm: 'Jimenez-CBP2025-MPP',
        profile: 'submission-53-tuned_spv',
        score: token.score,
        rawPrediction: token.rawPrediction,
        theta: this.theta,
        alpha: this.alpha,
        perspectives: TUNED_FEATURES.length,
        tableSizes: TABLE_SIZES,
        tableIndices: token.indices,
        selectedWeightValues: token.selectedWeights,
        historyConfiguration: {
          globalBits: GLOBAL_HISTORY_BITS,
          backwardGlobalBits: GLOBAL_HISTORY_BITS,
          localEntries: LOCAL_HISTORY_ENTRIES,
          localHistoryBits: LOCAL_HISTORY_BITS,
          pathEntries: PATH_HISTORY_LENGTH,
          backwardPathEntries: BACK_PATH_HISTORY_LENGTH,
          recencyDepth: RECENCY_DEPTH,
          blockSize: BLOCK_SIZE,
        },
        historyBitBudget: 46_843,
        mppWeightEntries: TABLE_SIZES.reduce((sum, size) => sum + size, 0),
        cbpSystemBudgetBits: CBP_SYSTEM_BUDGET_BITS,
        tageContextProvided: this.tageContexts.has(branch.dynamicId),
        featureTypes: TUNED_FEATURES.map((feature) => feature.type),
      },
    });
  }

  update(resolution: BranchResolution): void {
    const context = this.validateResolution(resolution);
    this.updateCore(context, resolution);
    this.resolvePending(resolution);
  }

  /** Apply Submission 53's speculative MPP training and history callback. */
  historyUpdatePhase(resolution: BranchResolution, phase: MPPHistoryUpdatePhaseContext): void {
    const context = this.validateResolution(resolution);
    const token = context.state as MPPToken;
    if (this.stagedResolutions.has(token.dynamicId)) {
      throw new Error(`MPP history update for ${token.dynamicId} was already applied.`);
    }
    if (typeof phase.overallPrediction !== 'boolean'
      || typeof phase.filtered !== 'boolean'
      || typeof phase.speculativeUpdateEnabled !== 'boolean') {
      throw new TypeError('MPP history-update phase requires boolean prediction/filter/throttle flags.');
    }

    const speculativeUpdateApplied = !phase.filtered
      && phase.speculativeUpdateEnabled
      && this.train(token, phase.overallPrediction);
    const actualNextPc = resolution.actualTaken
      ? resolution.branch.targetAddress
      : (resolution.branch.fallThroughAddress ?? getMips32FallThroughAddress(resolution.branch.pc));

    this.updateHistories(token, actualNextPc, resolution.actualTaken, phase.filtered);
    this.stagedResolutions.set(token.dynamicId, {
      overallPrediction: phase.overallPrediction,
      speculativeUpdateApplied,
    });
    this.lastSpeculativeUpdateApplied = speculativeUpdateApplied;
    this.lastOverallPrediction = phase.overallPrediction;
  }

  /** Apply Submission 53's resolution-time correction/training callback. */
  resolveUpdatePhase(resolution: BranchResolution, phase: MPPResolutionUpdatePhaseContext): void {
    const context = this.validateResolution(resolution);
    const token = context.state as MPPToken;
    const staged = this.stagedResolutions.get(token.dynamicId);
    if (!staged) throw new Error(`MPP resolution for ${token.dynamicId} arrived before historyUpdatePhase.`);
    if (typeof phase.resolutionTrainingAllowed !== 'boolean'
      || typeof phase.resolutionSpeculativeUpdateEnabled !== 'boolean') {
      throw new TypeError('MPP resolution phase requires boolean training/throttle flags.');
    }

    const actual = resolution.actualTaken;
    let updated = staged.speculativeUpdateApplied;
    if (staged.speculativeUpdateApplied) {
      this.retrain(token, staged.overallPrediction, actual);
    } else if (
      phase.resolutionTrainingAllowed
      && (staged.overallPrediction !== actual || !phase.resolutionSpeculativeUpdateEnabled)
    ) {
      updated = this.train(token, actual);
    }

    this.lastTrainingUpdated = updated;
    this.lastSpeculativeUpdateApplied = staged.speculativeUpdateApplied;
    this.lastOverallPrediction = staged.overallPrediction;
    this.stagedResolutions.delete(token.dynamicId);
    this.tageContexts.delete(token.dynamicId);
    this.trainingContexts.delete(token.dynamicId);
    this.resolvePending(resolution);
  }

  /** Drop an unresolved prediction that was squashed by a parent hybrid. Histories are resolution-driven, so no rollback is needed. */
  discardUnresolvedPrediction(dynamicId: string): boolean {
    const discarded = this.discardPendingPrediction(dynamicId);
    if (discarded) {
      this.tageContexts.delete(dynamicId);
      this.trainingContexts.delete(dynamicId);
      this.stagedResolutions.delete(dynamicId);
    }
    return discarded;
  }


  /** Capture all mutable MPP tables/histories plus one pending token for parent rollback. */
  captureRecoveryState(): MPPRecoveryStateSnapshot {
    return Object.freeze({
      weights: Object.freeze(this.weights.map((table) => table.slice())),
      theta: this.theta,
      globalHistory: this.globalHistory,
      backwardGlobalHistory: this.backwardGlobalHistory,
      localHistories: this.localHistories.slice(),
      acyclicHistories: Object.freeze(this.acyclicHistories.map((row) => row.slice())),
      modHistories: Object.freeze(this.modHistories.map((row) => row.slice())),
      modPathHistories: Object.freeze(this.modPathHistories.map((row) => row.slice())),
      pathHistory: this.pathHistory.slice(),
      backwardPathHistory: this.backwardPathHistory.slice(),
      recencyStack: this.recencyStack.slice(),
      blurryPathHistories: Object.freeze(this.blurryPathHistories.map((row) => row.slice())),
      imliCounters: [this.imliCounter1, this.imliCounter2, this.imliCounter3, this.imliCounter4] as const,
      tageContexts: Object.freeze(Array.from(this.tageContexts.entries(), ([id, value]) => [id, { ...value }] as const)),
      trainingContexts: Object.freeze(Array.from(this.trainingContexts.entries(), ([id, value]) => [id, { ...value }] as const)),
      stagedResolutions: Object.freeze(Array.from(this.stagedResolutions.entries(), ([id, value]) => [id, { ...value }] as const)),
      lastInputSequence: this.lastInputSequence,
      lastTrainingUpdated: this.lastTrainingUpdated,
      lastSpeculativeUpdateApplied: this.lastSpeculativeUpdateApplied,
      lastOverallPrediction: this.lastOverallPrediction,
    });
  }

  /** Restore MPP learning and every path-history family to a branch checkpoint. */
  restoreRecoveryState(snapshot: MPPRecoveryStateSnapshot): void {
    if (!snapshot || !Array.isArray(snapshot.weights) || snapshot.weights.length !== this.weights.length
      || !Number.isInteger(snapshot.theta) || snapshot.theta < THETA_MIN || snapshot.theta > THETA_MAX
      || !(snapshot.localHistories instanceof BigUint64Array) || snapshot.localHistories.length !== this.localHistories.length
      || !(snapshot.pathHistory instanceof Uint16Array) || snapshot.pathHistory.length !== this.pathHistory.length
      || !(snapshot.backwardPathHistory instanceof Uint16Array) || snapshot.backwardPathHistory.length !== this.backwardPathHistory.length
      || !(snapshot.recencyStack instanceof Uint16Array) || snapshot.recencyStack.length !== this.recencyStack.length
      || snapshot.acyclicHistories.length !== this.acyclicHistories.length
      || snapshot.modHistories.length !== this.modHistories.length
      || snapshot.modPathHistories.length !== this.modPathHistories.length
      || snapshot.blurryPathHistories.length !== this.blurryPathHistories.length
      || snapshot.imliCounters.length !== 4) {
      throw new RangeError('MPP recovery checkpoint has an invalid shape.');
    }
    for (let index = 0; index < this.weights.length; index++) {
      const source = snapshot.weights[index];
      const target = this.weights[index];
      if (!(source instanceof Int8Array) || !target || source.length !== target.length) {
        throw new RangeError(`MPP recovery checkpoint weight table ${index} is invalid.`);
      }
    }
    const validateRows = <T extends Uint8Array | Uint16Array | Uint32Array>(
      rows: readonly T[],
      targets: readonly T[],
      label: string,
    ): void => {
      for (let index = 0; index < targets.length; index++) {
        const source = rows[index];
        const target = targets[index];
        if (!source || !target || source.constructor !== target.constructor || source.length !== target.length) {
          throw new RangeError(`MPP recovery checkpoint ${label} row ${index} is invalid.`);
        }
      }
    };
    validateRows(snapshot.acyclicHistories, this.acyclicHistories, 'acyclic history');
    validateRows(snapshot.modHistories, this.modHistories, 'modulo history');
    validateRows(snapshot.modPathHistories, this.modPathHistories, 'modulo path history');
    validateRows(snapshot.blurryPathHistories, this.blurryPathHistories, 'blurry path history');
    if (!(snapshot.backwardGlobalHistory >= 0n && snapshot.backwardGlobalHistory <= UINT64_MASK)
      || !(snapshot.globalHistory >= 0n && snapshot.globalHistory <= UINT64_MASK)
      || !Number.isInteger(snapshot.lastInputSequence)) {
      throw new RangeError('MPP recovery checkpoint contains an invalid history scalar.');
    }

    for (let index = 0; index < this.weights.length; index++) this.weights[index]!.set(snapshot.weights[index]!);
    this.theta = snapshot.theta;
    this.globalHistory = snapshot.globalHistory;
    this.backwardGlobalHistory = snapshot.backwardGlobalHistory;
    this.localHistories.set(snapshot.localHistories);
    for (let index = 0; index < this.acyclicHistories.length; index++) this.acyclicHistories[index]!.set(snapshot.acyclicHistories[index]!);
    for (let index = 0; index < this.modHistories.length; index++) this.modHistories[index]!.set(snapshot.modHistories[index]!);
    for (let index = 0; index < this.modPathHistories.length; index++) this.modPathHistories[index]!.set(snapshot.modPathHistories[index]!);
    this.pathHistory.set(snapshot.pathHistory);
    this.backwardPathHistory.set(snapshot.backwardPathHistory);
    this.recencyStack.set(snapshot.recencyStack);
    for (let index = 0; index < this.blurryPathHistories.length; index++) this.blurryPathHistories[index]!.set(snapshot.blurryPathHistories[index]!);
    [this.imliCounter1, this.imliCounter2, this.imliCounter3, this.imliCounter4] = snapshot.imliCounters;
    this.tageContexts.clear();
    for (const [id, value] of snapshot.tageContexts) this.tageContexts.set(id, { ...value });
    this.trainingContexts.clear();
    for (const [id, value] of snapshot.trainingContexts) this.trainingContexts.set(id, { ...value });
    this.stagedResolutions.clear();
    for (const [id, value] of snapshot.stagedResolutions) this.stagedResolutions.set(id, { ...value });
    this.lastInputSequence = snapshot.lastInputSequence;
    this.lastTrainingUpdated = snapshot.lastTrainingUpdated;
    this.lastSpeculativeUpdateApplied = snapshot.lastSpeculativeUpdateApplied;
    this.lastOverallPrediction = snapshot.lastOverallPrediction;
  }

  /** Capture/restore the base lifecycle token that update() consumes. */
  captureRecoveryPendingContext(dynamicId: string): PendingPredictionContext {
    return this.capturePendingContext(dynamicId);
  }

  restoreRecoveryPendingContext(snapshot: PendingPredictionContext): void {
    this.restorePendingContext(snapshot);
  }

  /** Parent-owned rollback may discard a child token regardless of its local resolution status. */
  discardPredictionState(dynamicId: string): void {
    this.forgetPendingContext(dynamicId);
    this.tageContexts.delete(dynamicId);
    this.trainingContexts.delete(dynamicId);
    this.stagedResolutions.delete(dynamicId);
  }

  recover(recovery: PredictorRecovery): void {
    this.validateRecovery(recovery);
    // CBP-2025's MPP updates histories when the branch resolves, not at fetch.
    // For the in-order five-stage pipeline, no younger branch can have
    // contributed a resolved history entry before this older branch resolves.
    this.tageContexts.delete(recovery.branchDynamicId);
    this.trainingContexts.delete(recovery.branchDynamicId);
    this.stagedResolutions.delete(recovery.branchDynamicId);
    for (const dynamicId of recovery.squashedDynamicIds) {
      this.tageContexts.delete(dynamicId);
      this.trainingContexts.delete(dynamicId);
      this.stagedResolutions.delete(dynamicId);
    }
    this.finishRecovery(recovery);
  }

  reset(): void {
    this.resetHistories();
    for (const table of this.weights) table.fill(-32);
    this.tageContexts.clear();
    this.trainingContexts.clear();
    this.stagedResolutions.clear();
    this.lastInputSequence = -1;
    this.lastTrainingUpdated = false;
    this.lastSpeculativeUpdateApplied = false;
    this.lastOverallPrediction = true;
    this.theta = this.initialTheta;
    this.clearPending();
  }

  /**
   * Deterministic digest of the mutable author-visible MPP tables and histories.
   * Array lengths follow the tuned_spv[33] active geometry; unused backing
   * capacity in the C++ source is intentionally excluded from this digest.
   */
  stateDigest(): string {
    const digest = new MPPStateDigest();

    for (const table of this.weights) for (const weight of table) digest.byte(weight);
    digest.i32(this.imliCounter1); digest.i32(this.imliCounter2);
    digest.i32(this.imliCounter3); digest.i32(this.imliCounter4);
    digest.u64(this.globalHistory); digest.u64(this.backwardGlobalHistory);
    for (let index = 0; index < 22; index += 1) digest.u32(this.backwardPathHistory[index] ?? 0);
    for (const row of this.acyclicHistories) for (const value of row) digest.byte(value);
    for (const value of this.localHistories) digest.u64(value);
    for (const row of this.modHistories) for (const value of row) digest.byte(value);
    for (const row of this.modPathHistories) for (const value of row) digest.u32(value);
    for (const value of this.recencyStack) digest.u32(value);
    for (let index = 0; index < 27; index += 1) digest.u32(this.pathHistory[index] ?? 0);
    for (const row of this.blurryPathHistories) for (const value of row) digest.u32(value);
    digest.i32(this.theta);
    return digest.hex();
  }

  /** Read-only debugging snapshot; never exposes mutable predictor arrays. */
  get diagnostics(): Readonly<Record<string, unknown>> {
    return Object.freeze({
      theta: this.theta,
      lastTrainingUpdated: this.lastTrainingUpdated,
      lastSpeculativeUpdateApplied: this.lastSpeculativeUpdateApplied,
      lastOverallPrediction: this.lastOverallPrediction,
      tableSizes: TABLE_SIZES,
      tableCount: this.weights.length,
      weightEntries: TABLE_SIZES.reduce((sum, size) => sum + size, 0),
      globalHistory: this.globalHistory.toString(16),
      backwardGlobalHistory: this.backwardGlobalHistory.toString(16),
      localHistoryEntries: this.localHistories.length,
      pathHistoryEntries: this.pathHistory.length,
      recencyDepth: this.recencyStack.length,
      pendingPredictions: this.pendingPredictionCount,
    });
  }

  private computePrediction(branch: BranchInfo): MPPToken {
    const pc = branch.pc >>> 0;
    const pc2 = pcWord(pc);
    const hpc = pcHistoryHash(pc);
    const tageContext = this.tageContexts.get(branch.dynamicId) ?? { prediction: false, confidenceClass: 0 as const };
    const indices: number[] = [];
    const selectedWeights: number[] = [];
    let score = 0;

    for (let table = 0; table < TUNED_FEATURES.length; table++) {
      const feature = TUNED_FEATURES[table];
      if (!feature) throw new Error(`MPP feature specification ${table} is missing.`);
      let hash = this.getFeatureHash(feature, pc, pc2, tageContext);
      hash = u64(hash << 9n);
      hash ^= BigInt(pc2);
      hash = authorHash(hash, 4);
      if ((feature.xorFlags & 8) !== 0) hash = authorHash(hash, 1);
      if ((feature.xorFlags & 16) !== 0) hash = authorHash(hash, 2);
      if ((feature.xorFlags & 32) !== 0) hash = authorHash(hash, 3);

      const tableSize = TABLE_SIZES[table];
      const weights = this.weights[table];
      if (tableSize === undefined || !weights) throw new Error(`MPP weight table ${table} is missing.`);
      const index = Number(hash % BigInt(tableSize));
      indices.push(index);
      const weight = weights[index] ?? -32;
      selectedWeights.push(weight);
      score += weight === -32 ? 0 : (TRANSFER[weight + 31] ?? 0);
    }

    return { pc, pc2, hpc, indices, selectedWeights, score, rawPrediction: score >= 0, tageContext, dynamicId: branch.dynamicId };
  }

  private getFeatureHash(feature: FeatureSpec, pc: number, pc2: number, tage: TAGEContext): bigint {
    switch (feature.type) {
      case 'LOCAL': {
        const history = this.localHistories[localHistoryIndex(pc)] ?? 0n;
        const shifted = history >> BigInt(feature.p1);
        const mask = (1n << BigInt(feature.p2 - feature.p1)) - 1n;
        return shifted & mask;
      }
      case 'ACYCLIC': {
        const values = this.acyclicHistories[feature.p1];
        if (!values) throw new RangeError(`MPP acyclic history index ${feature.p1} is invalid.`);
        let result = 0n;
        for (let position = 0; position < feature.p1 + 2; position++) {
          if (values[position]) result ^= 1n << BigInt(position % BLOCK_SIZE);
        }
        return result;
      }
      case 'TAGE': {
        const direction = tage.prediction ? 1n : 0n;
        const confidence = BigInt(tage.confidenceClass);
        return (direction << BigInt(feature.p1)) ^ (confidence << BigInt(feature.p2));
      }
      case 'MODHIST': {
        const values = this.modHistories[feature.p1];
        if (!values) throw new RangeError(`MPP modulo history index ${feature.p1} is invalid.`);
        let result = 0n;
        for (let position = 0; position < feature.p2; position++) {
          if (values[position]) result ^= 1n << BigInt(position % BLOCK_SIZE);
        }
        return result;
      }
      case 'GHISTPATH': {
        const path = shiftedPath(this.pathHistory, feature.p3, feature.p4);
        const history = foldHistory(this.globalHistory, feature.p1, feature.p2);
        return u64(path + history);
      }
      case 'GHISTMODPATH': {
        const path = this.modPathHistories[feature.p1];
        const outcomes = this.modHistories[feature.p1];
        if (!path || !outcomes) throw new RangeError(`MPP modulo path index ${feature.p1} is invalid.`);
        let result = 0n;
        for (let position = 0; position < feature.p2; position++) {
          const paired = ((path[position] ?? 0) << 1) | (outcomes[position] ?? 0);
          result = u64((result << BigInt(feature.p3)) + BigInt(paired));
        }
        return result;
      }
      case 'RECENCYPOS': {
        for (let position = 0; position < feature.p1; position++) {
          if ((this.recencyStack[position] ?? 0) === pc2) {
            return BigInt(Math.floor((position * (TABLE_SIZES[TUNED_FEATURES.indexOf(feature)] ?? 0)) / feature.p1));
          }
        }
        const tableIndex = TUNED_FEATURES.indexOf(feature);
        return BigInt((TABLE_SIZES[tableIndex] ?? 1) - 1);
      }
      case 'IMLI': {
        if (feature.p1 === 1) return BigInt(this.imliCounter1);
        if (feature.p1 === 2) return BigInt(this.imliCounter2);
        if (feature.p1 === 3) return BigInt(this.imliCounter3);
        if (feature.p1 === 4) return BigInt(this.imliCounter4);
        throw new RangeError(`MPP IMLI counter ${feature.p1} is invalid.`);
      }
      case 'MODPATH': {
        const path = this.modPathHistories[feature.p1];
        if (!path) throw new RangeError(`MPP modulo path index ${feature.p1} is invalid.`);
        let result = 0n;
        for (let position = 0; position < feature.p2; position++) {
          result = u64((result << BigInt(feature.p3)) + BigInt(path[position] ?? 0));
        }
        return result;
      }
      case 'BLURRYPATH': {
        const values = this.blurryPathHistories[feature.p1];
        if (!values) throw new RangeError(`MPP blurry history scale ${feature.p1} is invalid.`);
        const delta = feature.p3 === -1 ? 0 : feature.p3;
        const integerShift = delta >> 2;
        const fractionalShift = delta & 3;
        let result = 0n;
        let shift = 0;
        let count = 0;
        for (let position = 0; position < feature.p2; position++) {
          result = u64(result + BigInt((values[position] ?? 0) >>> shift));
          count++;
          if (count === fractionalShift && fractionalShift !== 0) {
            shift += integerShift;
            count = 0;
          }
        }
        return result;
      }
      case 'RECENCY': {
        let result = 0n;
        for (let position = 0; position < feature.p1; position++) {
          result = u64((result << BigInt(feature.p2)) + BigInt(this.recencyStack[position] ?? 0));
        }
        return result;
      }
      case 'BACKPATH': {
        return shiftedPath(this.backwardPathHistory, feature.p1, feature.p2);
      }
      default: {
        const exhaustive: never = feature.type;
        throw new TypeError(`Unsupported MPP feature ${String(exhaustive)}.`);
      }
    }
  }

  private updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
    const token = context.state as MPPToken;
    const actual = resolution.actualTaken;
    const training = this.trainingContexts.get(token.dynamicId) ?? {
      overallPrediction: token.rawPrediction,
      filtered: false,
      speculativeUpdateEnabled: this.speculativeUpdate,
      resolutionTrainingAllowed: true,
      resolutionSpeculativeUpdateEnabled: this.speculativeUpdate,
    };

    // The reference mpp::spec_update trains from the final MPP/TAGE combiner
    // direction, which can differ from MPP's raw direction. If the outer
    // one-sided filters mark this branch as trivial, weights/theta are not
    // trained, but the configured filtered-history mask still advances every
    // history except per-PC local history.
    let updated = false;
    let speculativeUpdateApplied = false;

    // Reproduce the two distinct author callbacks. spec_update() uses the
    // one-sided-filter result and global speculative throttle as they stood
    // when the branch entered the speculative history stream. update() later
    // sees a potentially changed Bloom-filter result (after inserting the
    // actual outcome) and a potentially changed low-confidence throttle.
    if (!training.filtered && training.speculativeUpdateEnabled) {
      speculativeUpdateApplied = this.train(token, training.overallPrediction);
      updated = speculativeUpdateApplied;
    }

    if (speculativeUpdateApplied) {
      // The author's update() calls retrain() whenever u.updated is true,
      // even if the resolution-time filter now reports do_train=false.
      this.retrain(token, training.overallPrediction, actual);
    } else if (
      training.resolutionTrainingAllowed &&
      (training.overallPrediction !== actual || !training.resolutionSpeculativeUpdateEnabled)
    ) {
      // This covers newly non-trivial branches and branches resolved while
      // the combine.h low-confidence throttle has disabled speculative updates.
      updated = this.train(token, actual);
    }
    this.lastTrainingUpdated = updated;
    this.lastSpeculativeUpdateApplied = speculativeUpdateApplied;
    this.lastOverallPrediction = training.overallPrediction;

    const actualNextPc = actual
      ? resolution.branch.targetAddress
      : (resolution.branch.fallThroughAddress ?? getMips32FallThroughAddress(resolution.branch.pc));
    this.updateHistories(token, actualNextPc, actual, training.filtered);
    this.tageContexts.delete(token.dynamicId);
    this.trainingContexts.delete(token.dynamicId);
  }

  /** Returns true exactly when author train() modifies weights/theta. */
  private train(token: MPPToken, direction: boolean): boolean {
    // The C++ train() compares a signed sum against zero inclusively: a zero
    // score is considered correct for either outcome in its training test.
    const correct = direction ? token.score >= 0 : token.score <= 0;
    const magnitude = Math.abs(this.alpha * token.score);
    if (correct && magnitude > this.theta) return false;

    this.adjustTheta(correct, magnitude);
    for (let table = 0; table < token.indices.length; table++) {
      const weights = this.weights[table];
      const index = token.indices[table];
      if (!weights || index === undefined) continue;
      weights[index] = this.saturatingUpdate(weights[index] ?? -32, direction);
    }
    return true;
  }

  /** Reverses a wrong speculative direction and then applies the real outcome. */
  private retrain(token: MPPToken, overallPrediction: boolean, actual: boolean): void {
    if (overallPrediction === actual) return;
    for (let table = 0; table < token.indices.length; table++) {
      const weights = this.weights[table];
      const index = token.indices[table];
      if (!weights || index === undefined) continue;
      const first = this.saturatingUpdate(weights[index] ?? -32, actual);
      weights[index] = this.saturatingUpdate(first, actual);
    }
    const magnitude = Math.abs(this.alpha * token.score);
    const correct = token.rawPrediction === actual;
    this.adjustTheta(correct, magnitude);
    this.adjustTheta(correct, magnitude);
  }

  private adjustTheta(correct: boolean, magnitude: number): void {
    if (!correct) this.theta++;
    else if (magnitude < this.theta) this.theta--;
    this.theta = Math.max(THETA_MIN, Math.min(THETA_MAX, this.theta));
  }

  private saturatingUpdate(current: number, taken: boolean): number {
    if (current === -32) return taken ? 1 : -1;
    if (taken) return current < 31 ? current + 1 : 31;
    return current > -31 ? current - 1 : -31;
  }

  private updateHistories(token: MPPToken, actualNextPc: number, taken: boolean, filtered: boolean): void {
    const pc = token.pc;
    const hpc = token.hpc;
    const pc2 = token.pc2;
    const backward = (actualNextPc >>> 0) < pc;
    const hashedTaken = HASH_TAKEN
      ? (taken !== ((pc & (1 << HASH_TAKEN_BIT)) === 0))
      : taken;

    if (backward) {
      this.backwardGlobalHistory = shiftRegister(this.backwardGlobalHistory, hashedTaken, GLOBAL_HISTORY_WORD_BITS);
    }
    this.globalHistory = shiftRegister(this.globalHistory, hashedTaken, GLOBAL_HISTORY_WORD_BITS);

    if (backward) {
      shiftArray(this.backwardPathHistory, this.backwardPathHistory.length);
      this.backwardPathHistory[0] = pc2;
    }
    shiftArray(this.pathHistory, PATH_HISTORY_LENGTH);
    this.pathHistory[0] = pc2;

    for (let slot = 0; slot < this.acyclicHistories.length; slot++) {
      const row = this.acyclicHistories[slot];
      if (row) row[hpc % (slot + 2)] = hashedTaken ? 1 : 0;
    }

    for (let slot = 0; slot < this.modPathHistories.length; slot++) {
      const length = MOD_PATH_LENGTHS[slot] ?? 0;
      const values = this.modPathHistories[slot];
      if (length > 0 && values && hpc % (slot + 2) === 0) {
        shiftArray(values, length);
        values[0] = pc2;
      }
    }

    for (let scale = 0; scale < this.blurryPathHistories.length; scale++) {
      const values = this.blurryPathHistories[scale];
      if (!values) continue;
      const region = pc >>> scale;
      if (values[0] !== region) {
        shiftArray(values, values.length);
        values[0] = region;
      }
    }

    for (let slot = 0; slot < this.modHistories.length; slot++) {
      const length = MOD_HISTORY_LENGTHS[slot] ?? 0;
      const values = this.modHistories[slot];
      if (length > 0 && values && hpc % (slot + 2) === 0) {
        shiftArray(values, length);
        values[0] = hashedTaken ? 1 : 0;
      }
    }

    this.insertRecency(pc2);

    // Submission 53's record_filtered_mask is 191 (0b10111111): all MPP
    // histories advance for filtered branches except per-PC local history.
    if (!filtered || (RECORD_FILTERED_MASK & 64) !== 0) {
      const localIndex = localHistoryIndex(pc);
      const localMask = (1n << BigInt(LOCAL_HISTORY_BITS)) - 1n;
      this.localHistories[localIndex] = ((this.localHistories[localIndex] ?? 0n) << 1n | (taken ? 1n : 0n)) & localMask;
    }

    if (backward) {
      if (taken) this.imliCounter1 = (this.imliCounter1 + 1) >>> 0;
      else this.imliCounter1 = 0;
      if (!taken) this.imliCounter2 = (this.imliCounter2 + 1) >>> 0;
      else this.imliCounter2 = 0;
    } else {
      if (taken) this.imliCounter3 = (this.imliCounter3 + 1) >>> 0;
      else this.imliCounter3 = 0;
      if (!taken) this.imliCounter4 = (this.imliCounter4 + 1) >>> 0;
      else this.imliCounter4 = 0;
    }
  }

  private insertRecency(pc2: number): void {
    let index = 0;
    while (index < RECENCY_DEPTH && (this.recencyStack[index] ?? 0) !== pc2) index++;
    if (index === RECENCY_DEPTH) {
      index = RECENCY_DEPTH - 1;
      this.recencyStack[index] = pc2;
    }
    const value = this.recencyStack[index] ?? 0;
    for (let cursor = index; cursor >= 1; cursor--) {
      this.recencyStack[cursor] = this.recencyStack[cursor - 1] ?? 0;
    }
    this.recencyStack[0] = value;
  }

  private recordNonconditionalBranch(pcValue: number, targetValue: number, kind: UnconditionalTransferKind): void {
    const pc = pcValue >>> 0;
    const target = targetValue >>> 0;
    const pc2 = pcWord(pc);

    if (kind === 'direct-call') this.shiftNonconditionalAddressBits(pc, target, 64, 128);
    else if (kind === 'indirect-call') this.shiftNonconditionalAddressBits(pc, target, 16, 32);
    // The tuned xflag=208 has no bits for return or direct jump. Indirect jumps
    // also add no address bits in the author's nonconditional_branch routine.

    shiftArray(this.pathHistory, PATH_HISTORY_LENGTH);
    this.pathHistory[0] = pc2;
  }

  private shiftNonconditionalAddressBits(pcValue: number, targetValue: number, pcFlag: number, targetFlag: number): void {
    let pc = pcValue >>> PC_BIT;
    let target = targetValue >>> PC_BIT;
    if ((NONCONDITIONAL_HASH_FLAGS & pcFlag) !== 0) {
      for (let bit = 0; bit < NONCONDITIONAL_HASH_BITS; bit++) {
        this.globalHistory = shiftRegister(this.globalHistory, (pc & 1) !== 0, GLOBAL_HISTORY_WORD_BITS);
        pc >>>= 1;
      }
    }
    if ((NONCONDITIONAL_HASH_FLAGS & targetFlag) !== 0) {
      for (let bit = 0; bit < NONCONDITIONAL_HASH_BITS; bit++) {
        this.globalHistory = shiftRegister(this.globalHistory, (target & 1) !== 0, GLOBAL_HISTORY_WORD_BITS);
        target >>>= 1;
      }
    }
  }

  private inferTransferKind(opcode: string): UnconditionalTransferKind {
    const normalized = opcode.trim().toUpperCase();
    if (normalized === 'JAL' || normalized === 'BAL' || normalized === 'CALL') return 'direct-call';
    if (normalized === 'JALR' || normalized === 'CALLR') return 'indirect-call';
    if (normalized === 'JR' || normalized === 'JRX') return 'indirect-jump';
    if (normalized === 'RET' || normalized === 'RETURN') return 'return';
    return 'direct-jump';
  }

  private resetHistories(): void {
    this.globalHistory = 0n;
    this.backwardGlobalHistory = 0n;
    this.localHistories.fill(0n);
    for (const row of this.acyclicHistories) row.fill(0);
    for (const row of this.modHistories) row.fill(0);
    for (const row of this.modPathHistories) row.fill(0);
    this.pathHistory.fill(0);
    this.backwardPathHistory.fill(0);
    this.recencyStack.fill(0);
    for (const row of this.blurryPathHistories) row.fill(0);
    this.imliCounter1 = 0;
    this.imliCounter2 = 0;
    this.imliCounter3 = 0;
    this.imliCounter4 = 0;
  }
}

export type NonconditionalTransferKind = UnconditionalTransferKind;

export function createMPPConfig(config: Readonly<Record<string, unknown>> = {}): PredictorConfig {
  return Object.freeze({ ...MPP_METADATA.defaultConfig, ...config }) as PredictorConfig;
}

/** Useful for tests, diagnostics and documentation without exposing mutable specs. */
export const MPP_AUTHOR_PROFILE = Object.freeze({
  perspectiveCount: TUNED_FEATURES.length,
  tableSizes: TABLE_SIZES,
  historyBits: 46_843,
  globalHistoryBits: GLOBAL_HISTORY_BITS,
  localHistoryBits: LOCAL_HISTORY_BITS,
  localHistoryEntries: LOCAL_HISTORY_ENTRIES,
  pathHistoryEntries: PATH_HISTORY_LENGTH,
  backwardPathHistoryEntries: BACK_PATH_HISTORY_LENGTH,
  recencyDepth: RECENCY_DEPTH,
  blockSize: BLOCK_SIZE,
  theta: INITIAL_THETA,
  alpha: ALPHA,
  recordFilteredMask: RECORD_FILTERED_MASK,
});
