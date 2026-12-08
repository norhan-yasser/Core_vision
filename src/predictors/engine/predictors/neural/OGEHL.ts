/**
 * O-GEHL (Optimized/Offset GEHL) predictor.
 *
 * Implements the published eight-table O-GEHL fitting mechanisms:
 * - T0 is PC-only; T1/T3/T5/T7 use fixed geometric history lengths.
 * - T2/T4/T6 switch between L(2)/L(8), L(4)/L(9), and L(6)/L(10).
 * - A 9-bit aliasing counter and the one-bit T7 tags select short/long mode.
 * - A 7-bit threshold counter adapts selective training.
 *
 * This software profile also tracks the paper's 16-bit path history and
 * accepts real unconditional-control-flow events. Its 3-source XOR index
 * follows the paper's regular-sampling rule; the deterministic bit-position
 * schedule is explicit, and ahead-pipelined hardware timing is not modeled.
 */
import type { PendingPredictionContext } from '../../core/base/AbstractBranchPredictor.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../core/types/PredictorRecovery.js';
import type { BranchInfo } from '../../core/types/BranchInfo.js';
import type { PredictorInputEvent } from '../../core/types/PredictorInput.js';
import type { IResearchInputPredictor } from '../../core/interfaces/IResearchInputPredictor.js';
import { validateConfigNumber } from '../../utils/Validation.js';
import { pcWordAddress } from '../../utils/BitUtils.js';
import { GehlBase } from './base/GehlBase.js';

const PATH_HISTORY_BITS = 16;
const PATH_HISTORY_MASK = (1n << BigInt(PATH_HISTORY_BITS)) - 1n;

interface OGehlState {
  readonly indices: readonly number[];
  readonly score: number;
  readonly selectedLengths: readonly number[];
  readonly t7Index: number;
  readonly pcTag: number;
  readonly taggedT7Entry: boolean;
  readonly pathHistorySnapshot: bigint;
}

export const O_GEHL_METADATA: PredictorMetadata = {
  id: 'o-gehl',
  displayName: 'O-GEHL',
  family: 'neural',
  description: 'Eight-table GEHL predictor with the published T0 PC-only index, selective short/long history fitting on T2/T4/T6, T7 alias sensing, adaptive threshold fitting, and a 16-bit path-history input.',
  implementationStatus: 'complete',
  researchFidelity: 'paper-algorithm-faithful',
  researchEvidence: [
    {
      sourceKind: 'published-paper',
      result: 'algorithm-level-match',
      url: 'https://pages.cs.wisc.edu/~isca2005/papers/06B-03.PDF',
      details: 'Implements the eight-table O-GEHL algorithm-level mechanisms from Sections 2.3 and 3, including the GEHL score S = M/2 + sum(C_i): T0 PC-only; T2/T4/T6 short/long selection using the T7 aliasing bit and a signed 9-bit AC; signed 5-bit T0/T1 and 4-bit T2-T7 counters in the reference profile; selective updates; signed 7-bit dynamic threshold counter; 16-bit path history and unconditional-branch history input. Index hashing/table capacities are a configurable software abstraction; no author-code differential run or ahead-pipeline model is claimed.',
    },
  ],
  enabled: true,
  defaultConfig: {
    tableSize: 2048,
    historyBits: 512,
    counterBits: 4,
    historyTables: 8,
    trainingThreshold: 8,
    maximumThreshold: 127,
    minimumHistoryLength: 3,
    maximumHistoryLength: 200,
  },
  configSchema: [
    { key: 'tableSize', label: 'Main counter-table entries', description: 'T0 and T2-T7 entries; T1 and the T7 alias-tag table each use half this count. The default reproduces the published 64-Kbit O-GEHL table geometry.', type: 'number', defaultValue: 2048, minimum: 2, maximum: 65536, integer: true },
    { key: 'historyBits', label: 'History bits', description: 'Width of the retained global outcome history; the reference software profile reserves a 512-bit circular history buffer for up to 200-bit lookups.', type: 'number', defaultValue: 512, minimum: 16, maximum: 4096, integer: true },
    { key: 'counterBits', label: 'Fallback counter width', description: 'Retained for shared GEHL-base compatibility. O-GEHL uses the paper reference mix: 5-bit T0/T1 and 4-bit T2-T7.', type: 'number', defaultValue: 4, minimum: 2, maximum: 8, integer: true },
    { key: 'historyTables', label: 'GEHL tables', description: 'The O-GEHL history-fitting mechanism is defined for eight tables.', type: 'number', defaultValue: 8, minimum: 8, maximum: 8, integer: true },
    { key: 'trainingThreshold', label: 'Initial update threshold', description: 'Initial theta; dynamically fitted by the signed 7-bit threshold counter.', type: 'number', defaultValue: 8, minimum: 1, maximum: 127, integer: true },
    { key: 'maximumThreshold', label: 'Maximum update threshold', description: 'Software safety ceiling for adaptive theta; the reference profile allows the full configured 7-bit range.', type: 'number', defaultValue: 127, minimum: 1, maximum: 127, integer: true },
    { key: 'minimumHistoryLength', label: 'L(1)', description: 'Shortest non-zero geometric history length. The paper reference profile uses 3.', type: 'number', defaultValue: 3, minimum: 1, maximum: 64, integer: true },
    { key: 'maximumHistoryLength', label: 'L(10)', description: 'Longest O-GEHL history length. The paper reference profile uses 200.', type: 'number', defaultValue: 200, minimum: 12, maximum: 4096, integer: true },
  ],
  capabilities: ['direction-prediction', 'dynamic-id', 'reset', 'statistics', 'speculative-recovery'],
  requiredStaticMetadata: [],
  optionalInputs: ['unconditional-branch-outcome', 'call-stack'],
  limitations: [
    'The mechanism-level history fitting, selective update, threshold fitting and three-source XOR index structure follow Seznec ISCA 2005. For each index bit the software profile regularly samples one word-PC bit, one bit from the selected global-history window, and one bit from the min(L,16) path window, then XORs the three bits. The paper specifies regular three-input XOR selection but does not mandate a single unique bit schedule; this deterministic schedule is documented and tested.',
    'The default software table geometry matches the published 64-Kbit counter/tag organization, but JavaScript typed-array storage is not a physical SRAM implementation. The selected regular-sampling bit schedule is a deterministic software interpretation because the paper does not prescribe one unique bit-position schedule; the ahead-pipelined hardware schedule is not modeled.',
    'No event-by-event differential comparison against an author implementation or original CBP traces has been run.',
  ],
  paperReference: 'André Seznec, Analysis of the O-Geometric History Length Branch Predictor, ISCA 2005, DOI: 10.1109/ISCA.2005.13',
};

export class OGEHL extends GehlBase implements IResearchInputPredictor {
  private readonly candidateLengths: number[];
  private readonly t7Tags: Uint8Array;
  private readonly maximumThreshold: number;
  private readonly initialThreshold: number;
  private readonly maximumHistoryLength: number;
  private dynamicThreshold: number;
  private thresholdCounter = 0; // signed 7-bit TC: [-64, +63]
  private aliasingCounter = 0; // signed 9-bit AC: [-256, +255]
  private useLongHistory = true;
  private pathHistory = 0n;

  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(O_GEHL_METADATA, config, true);
    const minimumHistoryLength = validateConfigNumber(config, 'minimumHistoryLength', 3, 1, 64);
    this.maximumHistoryLength = validateConfigNumber(
      config,
      'maximumHistoryLength',
      Math.min(200, this.history.bits),
      minimumHistoryLength + 9,
      this.history.bits,
    );
    if (this.maximumHistoryLength < minimumHistoryLength + 9) {
      throw new RangeError('maximumHistoryLength must leave room for ten distinct geometric history lengths.');
    }
    this.maximumThreshold = validateConfigNumber(config, 'maximumThreshold', 127, 1, 127);
    this.initialThreshold = validateConfigNumber(config, 'trainingThreshold', 8, 1, 127);
    this.dynamicThreshold = this.initialThreshold;
    this.candidateLengths = this.createCandidateLengths(minimumHistoryLength, this.maximumHistoryLength);
    // Reference geometry: T1 has half as many counters; only half of T7
    // entries carry an alias tag. Untagged T7 entries do not train AC.
    this.tables[1] = new Int8Array(Math.floor(this.tableSize / 2));
    this.t7Tags = new Uint8Array(Math.floor(this.tableSize / 2));
  }

  /** Consume architecturally valid unconditional control transfers. */
  override consumeInput(event: PredictorInputEvent): void {
    if (event.kind === 'unconditional-branch') {
      if (event.committedPath === false) return;
      this.history.push(true);
      this.pathHistory = this.appendPathAddressBit(this.pathHistory, event.pc);
      return;
    }
    if (event.kind === 'control-flow') {
      if (event.committedPath === false) return;
      this.history.push(true);
      this.pathHistory = this.appendPathAddressBit(this.pathHistory, event.pc);
    }
  }

  /**
   * Add the branch's address bit speculatively to path history. The checkpoint
   * is retained in the pending state and restored on a misprediction.
   */
  override predict(branch: BranchInfo) {
    this.validatePredictionRequest(branch);
    const checkpoint = this.history.snapshot();
    const decision = this.predictCore(branch, checkpoint);
    const state = decision.state as OGehlState;
    this.history.push(decision.taken);
    this.pathHistory = this.appendPathAddressBit(state.pathHistorySnapshot, branch.pc);
    return this.issuePrediction(branch, decision.taken, {
      ...(decision.confidence === undefined ? {} : { confidence: decision.confidence }),
      ...(decision.debugInfo === undefined ? {} : { debugInfo: decision.debugInfo }),
      checkpoint,
      state,
    });
  }

  override recover(recovery: PredictorRecovery): void {
    const context = this.validateRecovery(recovery);
    if (typeof context.checkpoint !== 'bigint') {
      throw new Error('Missing global-history checkpoint for O-GEHL recovery.');
    }
    const state = context.state as OGehlState;
    this.history.restore(context.checkpoint);
    this.history.push(recovery.actualTaken);
    this.pathHistory = this.appendPathAddressBit(state.pathHistorySnapshot, context.branch.pc);
    this.finishRecovery(recovery);
  }

  protected override predictCore(branch: BranchInfo, history: bigint) {
    const selectedLengths = this.selectHistoryLengths();
    const pathSnapshot = this.pathHistory;
    const indices = selectedLengths.map((length, bank) => {
      const entries = this.tables[bank]!.length;
      const indexBits = Math.log2(entries);
      // The first GEHL component is deliberately address-only (T0).
      if (bank === 0) return pcWordAddress(branch.pc) & (entries - 1);
      return this.computeReferenceIndex(branch.pc, history, pathSnapshot, length, entries);
    });
    // O-GEHL retains the published GEHL score offset S = M/2 + sum(C_i).
    const score = indices.length / 2 + indices.reduce((sum, index, bank) => sum + (this.tables[bank]?.[index] ?? 0), 0);
    const taken = score >= 0;
    const t7Index = indices[7]!;
    const taggedT7Entry = t7Index < this.t7Tags.length;
    const state: OGehlState = {
      indices,
      score,
      selectedLengths,
      t7Index,
      pcTag: pcWordAddress(branch.pc) & 1,
      taggedT7Entry,
      pathHistorySnapshot: pathSnapshot,
    };
    return {
      taken,
      confidence: Math.min(1, Math.abs(score) / 80),
      state,
      debugInfo: {
        predictor: 'O-GEHL',
        indexMapping: 'per-index-bit XOR of regularly sampled word-PC, global-history, and min(L,16) path bits',
        historyLengths: selectedLengths,
        counterWidths: [5, 5, 4, 4, 4, 4, 4, 4],
        score,
        theta: this.dynamicThreshold,
        thresholdCounter: this.thresholdCounter,
        aliasingCounter: this.aliasingCounter,
        historyMode: this.useLongHistory ? 'long' : 'short',
        indices,
        tableEntries: this.tables.map((table) => table.length),
        historyBits: this.history.bits,
        taggedT7Entry,
        taggedT7Entries: this.t7Tags.length,
        pathHistory: pathSnapshot.toString(16).padStart(4, '0'),
      },
    };
  }

  protected override updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
    const state = context.state as OGehlState;
    const actual = resolution.actualTaken;
    const correct = (state.score >= 0) === actual;
    const margin = Math.abs(state.score);

    // The paper's GEHL policy trains every table on misses or |S| <= theta.
    if (!correct || margin < this.dynamicThreshold) {
      const direction = actual ? 1 : -1;
      for (let bank = 0; bank < state.indices.length; bank++) {
        const index = state.indices[bank]!;
        const table = this.tables[bank]!;
        const limit = bank < 2 ? 15 : 7; // T0/T1: signed 5-bit; T2-T7: signed 4-bit.
        table[index] = Math.max(-(limit + 1), Math.min(limit, (table[index] ?? 0) + direction));
      }
      this.updateHistoryLengthFit(state);
    }

    // Dynamic threshold fitting uses one signed 7-bit counter.
    if (!correct) {
      this.thresholdCounter = Math.min(63, this.thresholdCounter + 1);
      if (this.thresholdCounter === 63) {
        this.dynamicThreshold = Math.min(this.maximumThreshold, this.dynamicThreshold + 1);
        this.thresholdCounter = 0;
      }
    } else if (margin < this.dynamicThreshold) {
      this.thresholdCounter = Math.max(-64, this.thresholdCounter - 1);
      if (this.thresholdCounter === -64) {
        this.dynamicThreshold = Math.max(1, this.dynamicThreshold - 1);
        this.thresholdCounter = 0;
      }
    }
  }

  protected override resetCore(): void {
    super.resetCore();
    this.t7Tags.fill(0);
    this.dynamicThreshold = this.initialThreshold;
    this.thresholdCounter = 0;
    this.aliasingCounter = 0;
    this.useLongHistory = true;
    this.pathHistory = 0n;
  }

  private selectHistoryLengths(): number[] {
    const lengths = this.candidateLengths;
    return [
      0, // T0 is indexed by branch address only.
      lengths[1]!, // T1: L(1)
      this.useLongHistory ? lengths[8]! : lengths[2]!, // T2: L(8) / L(2)
      lengths[3]!, // T3: L(3)
      this.useLongHistory ? lengths[9]! : lengths[4]!, // T4: L(9) / L(4)
      lengths[5]!, // T5: L(5)
      this.useLongHistory ? lengths[10]! : lengths[6]!, // T6: L(10) / L(6)
      lengths[7]!, // T7: L(7), used for alias sensing
    ];
  }

  private updateHistoryLengthFit(state: OGehlState): void {
    // The reference attaches a tag to only half of T7's entries. Untagged
    // entries train T7 normally but are ignored by the alias estimator.
    if (!state.taggedT7Entry) return;

    const previousTag = this.t7Tags[state.t7Index] ?? 0;
    if (previousTag === state.pcTag) {
      // A matching one-bit tag is treated as a hit, including false tag hits.
      this.aliasingCounter = Math.min(255, this.aliasingCounter + 1);
    } else {
      // A tag miss is penalized by four, as in the published alias estimator.
      this.aliasingCounter = Math.max(-256, this.aliasingCounter - 4);
    }
    this.t7Tags[state.t7Index] = state.pcTag;

    // AC is a saturating signed 9-bit counter; retain its saturated value.
    if (this.aliasingCounter === 255) this.useLongHistory = true;
    else if (this.aliasingCounter === -256) this.useLongHistory = false;
  }

  private computeReferenceIndex(
    pc: number,
    globalHistory: bigint,
    pathHistory: bigint,
    historyLength: number,
    entries: number,
  ): number {
    const indexBits = Math.log2(entries);
    const wordPc = pcWordAddress(pc);
    const pathLength = Math.min(historyLength, PATH_HISTORY_BITS);
    let index = 0;

    // The paper's low-cost index computes each bit from one regularly sampled
    // bit of each source: address, global history and path history. This is a
    // three-input XOR gate per output bit, rather than a lossy salted hash.
    for (let bit = 0; bit < indexBits; bit++) {
      const addressBitPosition = Math.floor((bit * 32) / indexBits);
      const historyBitPosition = Math.floor((bit * historyLength) / indexBits);
      const pathBitPosition = pathLength === 0
        ? 0
        : Math.floor((bit * pathLength) / indexBits);
      const addressBit = (wordPc >>> addressBitPosition) & 1;
      const historyBit = Number((globalHistory >> BigInt(historyBitPosition)) & 1n);
      const pathBit = pathLength === 0
        ? 0
        : Number((pathHistory >> BigInt(pathBitPosition)) & 1n);
      index |= (addressBit ^ historyBit ^ pathBit) << bit;
    }
    return index & (entries - 1);
  }

  private createCandidateLengths(minimum: number, maximum: number): number[] {
    // Exact published reference lengths for L(1)..L(10) in the 64-Kbit
    // predictor. Keep this canonical profile rather than re-deriving it from
    // a generic exponential curve (which changes several banks materially).
    if (minimum === 3 && maximum === 200) {
      return [0, 3, 5, 8, 12, 19, 31, 49, 79, 125, 200];
    }

    const alpha = Math.pow(maximum / minimum, 1 / 9);
    const result = [0];
    for (let index = 1; index <= 10; index++) {
      const length = index === 1
        ? minimum
        : index === 10
          ? maximum
          : Math.floor(minimum * Math.pow(alpha, index - 1));
      result.push(Math.max(result[index - 1]! + 1, length));
    }
    result[10] = maximum;
    return result;
  }

  private appendPathAddressBit(history: bigint, pc: number): bigint {
    // MIPS PCs are word-aligned; the least-significant word-address bit is PC[2].
    const addressBit = BigInt(pcWordAddress(pc) & 1);
    return ((history << 1n) | addressBit) & PATH_HISTORY_MASK;
  }
}
