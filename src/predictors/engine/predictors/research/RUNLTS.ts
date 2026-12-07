import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import type { PredictorInputEvent, ArchitecturalValue, RegisterOperand } from '../../core/types/PredictorInput.js';
import { createResearchTageConfigSchema } from './researchTageConfigSchema.js';
import type { BranchResolution } from '../../core/types/BranchResolution.js';
import type { PendingPredictionContext } from '../../core/base/AbstractBranchPredictor.js';
import type { PredictorRecovery } from '../../core/types/PredictorRecovery.js';
import type { ResearchTageContext, ResearchTageDecision, ResearchTagePendingState } from './base/ResearchTAGEBase.js';
import { ResearchTAGEBase, branchPcHash, saturatingSigned } from './base/ResearchTAGEBase.js';
import { hash32 } from '../../utils/BitUtils.js';

type RegisterDigest = {
  readonly register: string;
  readonly bank: number;
  readonly digest: number;
};

type RegisterUsefulness = {
  readonly counters: [Int8Array, Int8Array, Int8Array];
};

type RunltsPending = {
  readonly dynamicId: string;
  readonly branchHash: number;
  readonly samples: readonly RegisterDigest[];
  readonly selected: readonly RegisterDigest[];
  readonly weightIndices: readonly (readonly [number, number, number])[];
  readonly usefulnessIndices: readonly (readonly [number, number, number])[];
  readonly tageScore: number;
  readonly rbiasScore: number;
  readonly combinedScore: number;
};

const WEIGHT_SIZES = [512, 256, 128] as const;
const WEIGHT_SALTS = [0x243f6a88, 0x85a308d3, 0x13198a2e] as const;
const UT_SALTS = [0xa4093822, 0x299f31d0, 0x082efa98] as const;
const MAX_REGISTER_TRACKING = 65;

function bitCountToRight(value: number): number {
  const unsigned = value >>> 0;
  return unsigned === 0 ? 32 : 31 - Math.clz32((unsigned & -unsigned) >>> 0);
}

export function runltsRegisterDigest(value: ArchitecturalValue): number {
  if (typeof value === 'boolean') return value ? 0xffff_ffff : 0;
  if (typeof value === 'number' && !Number.isInteger(value)) {
    // The paper keeps the sign and upper exponent bits for floating-point values.
    const buffer = new ArrayBuffer(8);
    const view = new DataView(buffer);
    view.setFloat64(0, value, false);
    return Number((view.getBigUint64(0, false) >> 55n) & 0x1ffn);
  }

  const word = Number(BigInt(typeof value === 'bigint' ? value : Math.trunc(value)) & 0xffff_ffffn) >>> 0;
  const trailingZeros = bitCountToRight(word);
  const trailingOnes = bitCountToRight(~word);
  const leadingZeros = Math.clz32(word);
  const leadingOnes = Math.clz32(~word);
  return (trailingZeros ^ trailingOnes ^ leadingZeros ^ leadingOnes ^ (word & 0x3f)) >>> 0;
}

export function runltsRegisterBank(register: string): number {
  const suffix = /(?:^|[^0-9])(\d+)$/.exec(register)?.[1];
  if (suffix !== undefined) {
    const logicalIndex = Number(suffix);
    if (Number.isSafeInteger(logicalIndex) && logicalIndex >= 0 && logicalIndex < 65) {
      // The paper's AArch64 mapping uses eight contiguous groups: x0-x8,
      // followed by seven groups of eight logical registers each.
      return logicalIndex <= 8 ? 0 : 1 + Math.floor((logicalIndex - 9) / 8);
    }
  }
  let hash = 0;
  for (let index = 0; index < register.length; index++) hash = Math.imul(hash ^ register.charCodeAt(index), 0x45d9f3b);
  return hash32(hash) & 7;
}

function normalizeOperands(operands: readonly RegisterOperand[]): RegisterDigest[] {
  const latest = new Map<string, RegisterDigest>();
  for (const operand of operands) {
    const register = String(operand.register);
    latest.set(register, { register, bank: runltsRegisterBank(register), digest: runltsRegisterDigest(operand.value) });
  }
  return [...latest.values()];
}

/**
 * RUNLTS — research-inspired software model of the ISCA 2026 design.
 *
 * This implementation now uses the paper's 19-entry history-length profile
 * and models RBias as a banked, three-skewed-table statistical-correction
 * component. The host trace API exposes branch-associated source operands,
 * not the complete 65-register speculative digest table with decode/execute
 * ROB forwarding. The contiguous eight-bank register grouping is modelled,
 * but the RBias input/recovery path remains an explicit approximation.
 */
export const RUNLTS_METADATA: PredictorMetadata = {
  id: 'runlts',
  displayName: 'RUNLTS',
  family: 'tage',
  description: 'Educational RUNLTS model with the published 19-length history profile and a banked three-table RBias statistical corrector over available register-value digests.',
  implementationStatus: 'educational',
  enabled: true,
  defaultConfig: { tableSize: 4096, taggedTableSize: 1024, historyBits: 3000, tagBits: 12, taggedTables: 19 },
  configSchema: createResearchTageConfigSchema({ baseTableSize: 4096, taggedTableSize: 1024, historyBits: 3000, tagBits: 12 }),
  capabilities: ['direction-prediction', 'speculative-history-recovery', 'optional-rich-inputs', 'research-inspired'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-pc', 'branch-opcode', 'branch-target', 'branch-outcome'],
  optionalInputs: ['register-values', 'instruction-stream', 'cycle-timing'],
  researchFidelity: 'unverified',
  researchEvidence: [
    { sourceKind: 'author-implementation', result: 'not-compared', url: 'https://zenodo.org/records/19453059', details: "The ISCA 2026 artifact record provides the authors' simulator source and modified gem5 implementation. It could not be downloaded/executed in this environment; this TypeScript implementation is not author-code verified." },
    { sourceKind: 'published-paper', result: 'partial-match', url: 'https://doi.org/10.1109/ISCA66397.2026.00051', details: 'Updated to the published 19-length history profile and the three-table/banked RBias correction structure. The complete digest table, speculative ROB-value forwarding, full SC feature set, allocation throttling, BrIMLI/TaIMLI, and call-stack history are not reproduced.' },
  ],
  paperReference: 'RUNLTS: Branch Prediction with Register-Value Correlations and Hierarchical Table Orchestration, 53rd ACM/IEEE International Symposium on Computer Architecture (ISCA), 2026.',
  paper: {
    title: 'RUNLTS: Branch Prediction with Register-Value Correlations and Hierarchical Table Orchestration',
    authors: ['Toru Koizumi', 'Toshiki Maekawa', 'Masanari Mizuno', 'Maru Kuroki', 'Tomoaki Tsumura', 'Ryota Shioya'],
    venue: '53rd ACM/IEEE International Symposium on Computer Architecture (ISCA)',
    year: 2026,
    url: 'https://doi.org/10.1109/ISCA66397.2026.00051',
    artifactUrl: 'https://doi.org/10.5281/zenodo.19453059',
    version: 'ISCA 2026 final published design (supersedes the CBP-NG 2025 version)',
  },
  limitations: [
    'The 19 published history lengths are present, but table capacities, entry formats, replacement, and the paper-specific allocation-throttling policy are not yet bit-accurate.',
    'RBias uses the published integer/float/flag digest principles, three differently hashed weight tables, the paper’s contiguous 9+8×7 logical-register bank mapping, usefulness tracking, and a 2.5 correction gain. The simulator input contract only supplies branch-associated operands; it does not provide all architectural registers or the paper’s decode/execute/ROB digest-table state.',
    'The paper’s complete SC (including BrIMLI/TaIMLI and call-stack history), speculative register digest recovery, and exact author simulator schedule remain unimplemented.',
    'This TypeScript model is not a bit-for-bit reproduction of the authors’ simulator or RTL and makes no published MPKI/latency/storage claim.',
  ],
};

export class RUNLTS extends ResearchTAGEBase {
  private readonly weightTables: [Int8Array, Int8Array, Int8Array] = [
    new Int8Array(WEIGHT_SIZES[0]),
    new Int8Array(WEIGHT_SIZES[1]),
    new Int8Array(WEIGHT_SIZES[2]),
  ];
  private readonly usefulnessByRegister = new Map<string, RegisterUsefulness>();
  private readonly samplesByBranch = new Map<string, RegisterDigest[]>();

  constructor(config: Readonly<Record<string, unknown>> = {}) {
    super(RUNLTS_METADATA, config, {
      historyLengths: [0, 6, 9, 12, 18, 26, 37, 54, 78, 112, 161, 232, 335, 482, 695, 1002, 1444, 2081, 3000],
      defaultBaseTableSize: 4096,
      defaultTaggedTableSize: 1024,
    });
  }

  override consumeInput(event: PredictorInputEvent): void {
    super.consumeInput(event);
    if (event.kind !== 'instruction' || !event.associatedBranchId || !event.sourceOperands?.length) return;

    const values = normalizeOperands(event.sourceOperands);
    if (values.length === 0) return;
    this.samplesByBranch.delete(event.associatedBranchId);
    this.samplesByBranch.set(event.associatedBranchId, values);
    while (this.samplesByBranch.size > 8192) {
      const oldest = this.samplesByBranch.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.samplesByBranch.delete(oldest);
    }
  }

  protected predictAlgorithm(context: ResearchTageContext): ResearchTageDecision {
    const { branch, tage } = context;
    const samples = this.samplesByBranch.get(branch.dynamicId) ?? [];
    const branchHash = branchPcHash(branch.pc);
    const selected = this.selectRegisters(branchHash, samples);
    const weightIndices = selected.map((sample) => this.getWeightIndices(branchHash, sample.digest));
    const usefulnessIndices = selected.map((sample) => this.getUsefulnessIndices(branchHash));
    const rbiasTableContributions: [number, number, number] = [0, 0, 0];
    for (const indices of weightIndices) {
      for (let table = 0; table < 3; table++) {
        rbiasTableContributions[table] = (rbiasTableContributions[table] ?? 0) + (this.weightTables[table]![indices[table]!] ?? 0);
      }
    }
    const rbiasScore = rbiasTableContributions.reduce((sum, contribution) => sum + contribution, 0);

    // RBias is an SC component: it contributes to the TAGE score instead of
    // replacing the TAGE decision whenever an independent counter is strong.
    const combinedScore = tage.score + rbiasScore * 2.5;
    const taken = combinedScore >= 0;
    const state: RunltsPending = {
      dynamicId: branch.dynamicId,
      branchHash,
      samples,
      selected,
      weightIndices,
      usefulnessIndices,
      tageScore: tage.score,
      rbiasScore,
      combinedScore,
    };

    return {
      taken,
      selected: selected.length > 0 ? 'tage-sc-plus-banked-rbias' : 'tage-sc-fallback-no-register-digests',
      confidence: Math.min(1, Math.abs(combinedScore) / 24),
      algorithmState: state,
      debugInfo: {
        registerDigestCount: samples.length,
        selectedRegisterCount: selected.length,
        registerBankAssignments: samples.map((sample) => ({ register: sample.register, bank: sample.bank })),
        selectedRegisters: selected.map((sample) => sample.register),
        rbiasRawScore: rbiasScore,
        rbiasTableContributions,
        rbiasGain: 2.5,
        tageScore: tage.score,
        combinedStatisticalCorrectionScore: combinedScore,
        historyProfile: '0,6,9,12,18,26,37,54,78,112,161,232,335,482,695,1002,1444,2081,3000',
      },
    };
  }

  protected override recoverCore(context: PendingPredictionContext, recovery: PredictorRecovery): void {
    super.recoverCore(context, recovery);
    this.samplesByBranch.delete(context.branch.dynamicId);
    for (const dynamicId of recovery.squashedDynamicIds) this.samplesByBranch.delete(dynamicId);
  }

  protected updateAlgorithm(state: ResearchTagePendingState, resolution: BranchResolution): void {
    const token = state.algorithmState as RunltsPending | undefined;
    if (!token) return;

    const needsTraining = (token.combinedScore >= 0) !== resolution.actualTaken || Math.abs(token.combinedScore) < 8;
    if (needsTraining && token.samples.length > 0) {
      const trainingSet = this.selectTrainingRegisters(token);
      const target = resolution.actualTaken ? 1 : -1;
      const tageWasCorrect = (token.tageScore >= 0) === resolution.actualTaken;
      const rbiasWasCorrect = (token.combinedScore >= 0) === resolution.actualTaken;

      for (const sample of trainingSet) {
        const indices = this.getWeightIndices(token.branchHash, sample.digest);
        for (let table = 0; table < 3; table++) {
          const weights = this.weightTables[table]!;
          const index = indices[table]!;
          weights[index] = saturatingSigned((weights[index] ?? 0) + target, -31, 31);
        }

        // The UT tracks whether the RBias contribution changes a TAGE error
        // into a correct result (or changes a correct result into an error).
        if (tageWasCorrect !== rbiasWasCorrect) {
          const counters = this.getRegisterUsefulness(sample.register).counters;
          const utIndices = this.getUsefulnessIndices(token.branchHash);
          for (let table = 0; table < 3; table++) {
            const counter = counters[table]!;
            const index = utIndices[table]!;
            const delta = rbiasWasCorrect ? 1 : -1;
            counter[index] = saturatingSigned((counter[index] ?? 0) + delta, -3, 3);
          }
        }
      }
    }

    this.samplesByBranch.delete(token.dynamicId);
  }

  protected override getFallbackReason(context: Omit<ResearchTageContext, 'tage' | 'banksUsed'>): string {
    return this.samplesByBranch.has(context.branch.dynamicId)
      ? 'Available branch-associated register digests feed the banked RBias SC component.'
      : 'No branch-associated register values: prediction uses the TAGE-SC history path.';
  }

  protected override resetAlgorithm(): void {
    for (const table of this.weightTables) table.fill(0);
    this.usefulnessByRegister.clear();
    this.samplesByBranch.clear();
  }

  private selectRegisters(branchHash: number, samples: readonly RegisterDigest[]): RegisterDigest[] {
    const bestByBank = new Map<number, { sample: RegisterDigest; score: number }>();
    for (const sample of samples) {
      const score = this.getRegisterUsefulness(sample.register).counters.reduce((sum, table, index) => {
        const counterIndex = this.getUsefulnessIndices(branchHash)[index]!;
        return sum + (table[counterIndex] ?? 0);
      }, 0);
      const existing = bestByBank.get(sample.bank);
      if (!existing || score > existing.score) bestByBank.set(sample.bank, { sample, score });
    }
    return [...bestByBank.values()].filter((entry) => entry.score > 0).map((entry) => entry.sample);
  }

  private selectTrainingRegisters(token: RunltsPending): RegisterDigest[] {
    const selectedByBank = new Map(token.selected.map((sample) => [sample.bank, sample]));
    const allByBank = new Map<number, RegisterDigest[]>();
    for (const sample of token.samples) {
      const bank = allByBank.get(sample.bank) ?? [];
      bank.push(sample);
      allByBank.set(sample.bank, bank);
    }
    const result: RegisterDigest[] = [];
    for (const [bankIndex, available] of allByBank) {
      const selected = selectedByBank.get(bankIndex);
      if (selected) result.push(selected);
      else {
        // Deterministic pseudo-random exploration, avoiding non-repeatable tests.
        const choice = hash32(token.branchHash ^ (bankIndex * 0x9e3779b9)) % available.length;
        result.push(available[choice]!);
      }
    }
    return result;
  }

  private getRegisterUsefulness(register: string): RegisterUsefulness {
    const existing = this.usefulnessByRegister.get(register);
    if (existing) {
      this.usefulnessByRegister.delete(register);
      this.usefulnessByRegister.set(register, existing);
      return existing;
    }
    const created: RegisterUsefulness = {
      counters: [new Int8Array(8), new Int8Array(8), new Int8Array(8)],
    };
    for (const table of created.counters) table.fill(1);
    this.usefulnessByRegister.set(register, created);
    while (this.usefulnessByRegister.size > MAX_REGISTER_TRACKING) {
      const oldest = this.usefulnessByRegister.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.usefulnessByRegister.delete(oldest);
    }
    return created;
  }

  private getWeightIndices(branchHash: number, digest: number): [number, number, number] {
    return [
      hash32(branchHash ^ digest, WEIGHT_SALTS[0]) & (WEIGHT_SIZES[0] - 1),
      hash32(branchHash ^ digest, WEIGHT_SALTS[1]) & (WEIGHT_SIZES[1] - 1),
      hash32(branchHash ^ digest, WEIGHT_SALTS[2]) & (WEIGHT_SIZES[2] - 1),
    ];
  }

  private getUsefulnessIndices(branchHash: number): [number, number, number] {
    return [
      hash32(branchHash, UT_SALTS[0]) & 7,
      hash32(branchHash, UT_SALTS[1]) & 7,
      hash32(branchHash, UT_SALTS[2]) & 7,
    ];
  }
}
