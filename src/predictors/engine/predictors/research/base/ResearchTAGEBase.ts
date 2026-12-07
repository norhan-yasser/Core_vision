/**
 * Shared infrastructure for the independent CBP/ISCA research predictors.
 *
 * This file deliberately contains only mechanisms shared by the designs:
 * speculative global history, common tagged-table lookup/allocation,
 * dynamic-branch bookkeeping, block input, optional event ingestion and
 * misprediction cleanup. Algorithm-specific prediction and training stay in
 * each predictor's own file.
 */
import { GlobalHistoryPredictor } from '../../dynamic/base/GlobalHistoryPredictor.js';
import type { PendingPredictionContext } from '../../../core/base/AbstractBranchPredictor.js';
import { getMips32FallThroughAddress, type BranchInfo } from '../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../core/types/PredictorMetadata.js';
import type {
  PredictorInputEvent,
  FetchBlockInputEvent,
  ArchitecturalValue,
} from '../../../core/types/PredictorInput.js';
import type { IResearchInputPredictor } from '../../../core/interfaces/IResearchInputPredictor.js';
import type { IBlockBranchPredictor, BlockBranchPrediction } from '../../../core/interfaces/IBlockBranchPredictor.js';
import { foldHistory, hash32, pcWordAddress } from '../../../utils/BitUtils.js';
import { validateConfigNumber } from '../../../utils/Validation.js';

export interface ResearchTageBank {
  readonly historyLength: number;
  readonly mask: number;
  readonly tags: Uint32Array;
  readonly counters: Int8Array;
  readonly useful: Uint8Array;
  readonly valid: Uint8Array;
  /** Optional full-width software identity tag for ahead-pipelined block history. */
  readonly secondaryTags?: Uint32Array;
}

export interface ResearchTageToken {
  readonly baseIndex: number;
  readonly basePrediction: boolean;
  readonly provider: number;
  readonly providerIndex: number;
  readonly providerTag: number;
  readonly providerPrediction: boolean;
  readonly providerCounter: number;
  readonly score: number;
  readonly allocations: readonly { readonly index: number; readonly tag: number; readonly secondaryTag?: number }[];
  readonly secondaryTagChecks?: number;
  readonly secondaryTagMatches?: number;
}

export interface ResearchTageContext {
  readonly branch: BranchInfo;
  readonly history: bigint;
  readonly rank: number;
  readonly previousBlockPc: number;
  readonly blockStartPc: number;
  readonly contextKey: string;
  readonly registerFingerprint?: number;
  readonly pipelineStage?: 'fetch' | 'decode' | 'rename' | 'execute' | 'resolve' | 'commit' | 'squash';
  readonly banksUsed: number;
  readonly tage: ResearchTageToken;
}

export interface ResearchTageDecision {
  readonly taken: boolean;
  readonly selected: string;
  readonly confidence?: number;
  readonly algorithmState?: unknown;
  readonly debugInfo?: Readonly<Record<string, unknown>>;
}

export interface ResearchTagePendingState {
  readonly tage: ResearchTageToken;
  readonly rank: number;
  readonly previousBlockPc: number;
  readonly blockStartPc: number;
  readonly registerFingerprint?: number;
  readonly algorithmState?: unknown;
}

export interface ResearchTageOptions {
  readonly historyLengths: readonly number[];
  /** Allocate a separate previous-block identity tag for every entry. */
  readonly secondaryTag?: boolean;
  readonly defaultBaseTableSize?: number;
  readonly defaultTaggedTableSize?: number;
  readonly defaultTagBits?: number;
}

function toUnsigned(value: ArchitecturalValue): number {
  if (typeof value === 'boolean') return value ? 1 : 0;
  return Number(BigInt(typeof value === 'bigint' ? value : Math.trunc(value)) & 0xffff_ffffn) >>> 0;
}

export function saturatingSigned(value: number, minimum = -3, maximum = 3): number {
  return Math.max(minimum, Math.min(maximum, value));
}

export function saturatingUnsigned(value: number, maximum = 3): number {
  return Math.max(0, Math.min(maximum, value));
}

export function counterPredictsTaken(value: number): boolean {
  return value >= 0;
}

export function branchPcHash(pc: number): number {
  return hash32(pcWordAddress(pc));
}

/**
 * Shared TAGE-style engine. Subclasses must implement their own decision and
 * update rules; no predictor ID/design switch exists in this file.
 */
export abstract class ResearchTAGEBase extends GlobalHistoryPredictor implements IResearchInputPredictor, IBlockBranchPredictor {
  protected readonly banks: ResearchTageBank[];
  protected readonly baseCounters: Uint8Array;
  protected readonly baseMask: number;
  protected readonly bankMask: number;
  protected readonly tagMask: number;

  private readonly instructionByDynamicId = new Map<string, number[]>();
  private readonly unconditionalPath: number[] = [];
  private readonly contextStack: string[] = [];
  private readonly rankByDynamicId = new Map<string, number>();
  private readonly previousBlockPcById = new Map<string, number>();
  private readonly blockStartPcById = new Map<string, number>();
  private readonly timingHintByBranch = new Map<string, number>();
  private readonly pipelineStageByBranch = new Map<string, 'fetch' | 'decode' | 'rename' | 'execute' | 'resolve' | 'commit' | 'squash'>();
  protected readonly prefetchedContexts = new Set<string>();
  private readonly maximumPendingInputEntries = 8192;
  private readonly maximumPrefetchedContexts = 4096;
  private previousBlockLastBranchPc = 0;
  private explicitContext = '';
  private latestCycle = 0;
  private activeBlockId = '';
  private activePreviousBlockPc = 0;
  private activeBlockStartPc = 0;

  protected constructor(
    metadata: PredictorMetadata,
    config: Readonly<Record<string, unknown>> = {},
    options: ResearchTageOptions,
  ) {
    const baseSize = validateConfigNumber(
      config,
      'baseTableSize',
      options.defaultBaseTableSize ?? Number(metadata.defaultConfig.tableSize ?? 4096),
      256,
      65536,
    );
    const bankSize = validateConfigNumber(
      config,
      'taggedTableSize',
      options.defaultTaggedTableSize ?? Number(metadata.defaultConfig.taggedTableSize ?? 1024),
      64,
      8192,
    );
    const tagBits = validateConfigNumber(config, 'tagBits', options.defaultTagBits ?? Number(metadata.defaultConfig.tagBits ?? 12), 6, 16);
    if ((baseSize & (baseSize - 1)) !== 0 || (bankSize & (bankSize - 1)) !== 0) {
      throw new RangeError('Research predictor table sizes must be powers of two.');
    }
    super(metadata, {
      ...metadata.defaultConfig,
      ...config,
      tableSize: config.tableSize ?? baseSize,
      historyBits: config.historyBits ?? Number(metadata.defaultConfig.historyBits ?? 128),
    });

    this.baseCounters = new Uint8Array(baseSize);
    this.baseCounters.fill(1);
    this.baseMask = baseSize - 1;
    this.bankMask = bankSize - 1;
    this.tagMask = (1 << tagBits) - 1;
    this.banks = options.historyLengths.map((length) => {
      const counters = new Int8Array(bankSize);
      counters.fill(-1);
      return {
        historyLength: Math.min(length, this.history.bits),
        mask: bankSize - 1,
        tags: new Uint32Array(bankSize),
        counters,
        useful: new Uint8Array(bankSize),
        valid: new Uint8Array(bankSize),
        ...(options.secondaryTag ? { secondaryTags: new Uint32Array(bankSize) } : {}),
      };
    });
  }

  /** Algorithm-specific prediction. The returned state is kept private until resolution. */
  protected abstract predictAlgorithm(context: ResearchTageContext): ResearchTageDecision;

  /** Algorithm-specific training after the shared TAGE tables are updated. */
  protected abstract updateAlgorithm(
    state: ResearchTagePendingState,
    resolution: BranchResolution,
    originalContext: PendingPredictionContext,
  ): void;

  /** Optional algorithm-specific state reset. */
  protected resetAlgorithm(): void {}

  /** Override only when a published design uses a different base-table index. */
  protected getBaseTableIndex(pc: number, _rank: number, _blockStartPc = pc): number {
    return branchPcHash(pc) & this.baseMask;
  }

  /** Override for rank/block-sensitive tagged-bank indexing. */
  protected getTaggedBankKey(
    pc: number,
    foldedHistory: number,
    _rank: number,
    _previousBlockPc: number,
    _bankIndex: number,
    _blockStartPc = pc,
  ): number {
    return branchPcHash(pc) ^ foldedHistory;
  }

  /** Optional independent per-entry tag; used by ahead-pipelined block designs. */
  protected getTaggedBankSecondaryTag(_pc: number, _previousBlockPc: number, _rank: number, _bankIndex: number): number | undefined {
    return undefined;
  }

  /** Override when a timing-aware design limits the number of consulted banks. */
  protected getBankLookupLimit(_context: Omit<ResearchTageContext, 'tage' | 'banksUsed'>): number {
    return this.banks.length;
  }

  /** Stop a rank-based block after a paper-defined terminal prediction. */
  protected shouldStopBlockPrediction(
    _branch: BranchInfo,
    _prediction: BlockBranchPrediction['prediction'],
    _rank: number,
  ): boolean {
    return false;
  }

  /** Optional-input fallback explanation; algorithm files may specialize it. */
  protected getFallbackReason(context: Omit<ResearchTageContext, 'tage' | 'banksUsed'>): string {
    return 'Optional research inputs were absent or were not required by this predictor.';
  }

  /** Receives optional decoded-instruction, path, context, block, and timing events. */
  override consumeInput(event: PredictorInputEvent): void {
    switch (event.kind) {
      case 'instruction': {
        const operands = event.sourceOperands ?? [];
        if (event.associatedBranchId && operands.length > 0) {
          this.setBoundedMap(this.instructionByDynamicId, event.associatedBranchId, operands.map((operand) => toUnsigned(operand.value)));
        }
        break;
      }
      case 'unconditional-branch':
        if (event.committedPath !== false) this.pushUnconditionalPath(event.pc);
        break;
      case 'control-flow':
        if (event.committedPath === false) break;
        if (event.operation === 'call') {
          this.contextStack.push(String(event.functionId ?? event.targetAddress));
          if (this.contextStack.length > 256) this.contextStack.shift();
        }
        else if (event.operation === 'return' && this.contextStack.length > 0) this.contextStack.pop();
        if (event.contextId !== undefined) this.explicitContext = String(event.contextId);
        this.pushUnconditionalPath(event.pc);
        break;
      case 'pipeline':
        this.latestCycle = Math.max(this.latestCycle, event.cycle);
        if (event.associatedBranchId) {
          this.setBoundedMap(this.timingHintByBranch, event.associatedBranchId, event.cycle);
          this.setBoundedMap(this.pipelineStageByBranch, event.associatedBranchId, event.stage);
        }
        break;
      case 'fetch-block':
        if (event.committedPath !== false) {
          const previousBlockPc = event.previousBlockLastBranchPc === undefined
            ? this.previousBlockLastBranchPc
            : pcWordAddress(event.previousBlockLastBranchPc);
          event.conditionalBranches.forEach((branch, index) => {
            this.setBoundedMap(this.rankByDynamicId, branch.dynamicId, index + 1);
            this.setBoundedMap(this.previousBlockPcById, branch.dynamicId, previousBlockPc);
            this.setBoundedMap(this.blockStartPcById, branch.dynamicId, event.startPc >>> 0);
          });
          const lastBranch = event.conditionalBranches.at(-1);
          if (lastBranch) this.previousBlockLastBranchPc = pcWordAddress(lastBranch.pc);
        }
        break;
      case 'prefetch':
        if (event.action === 'complete' || event.action === 'insert') {
          const contextId = String(event.contextId);
          this.prefetchedContexts.delete(contextId);
          this.prefetchedContexts.add(contextId);
          while (this.prefetchedContexts.size > this.maximumPrefetchedContexts) {
            const oldest = this.prefetchedContexts.values().next().value as string | undefined;
            if (oldest === undefined) break;
            this.prefetchedContexts.delete(oldest);
          }
        }
        else if (event.action === 'evict' || event.action === 'cancel') this.prefetchedContexts.delete(String(event.contextId));
        break;
      case 'memory-access':
        // The shared research TAGE substrate has no memory-value dependency.
        break;
    }
  }

  /** Predicts the conditional branches of a supplied fetch block in occurrence order. */
  predictBlock(block: FetchBlockInputEvent): readonly BlockBranchPrediction[] {
    const results: BlockBranchPrediction[] = [];
    const previousBlock = block.previousBlockLastBranchPc === undefined
      ? this.previousBlockLastBranchPc
      : pcWordAddress(block.previousBlockLastBranchPc);
    for (const instruction of block.instructions) this.consumeInput(instruction);
    this.activeBlockId = block.blockId;
    this.activePreviousBlockPc = previousBlock;
    this.activeBlockStartPc = block.startPc >>> 0;

    for (let index = 0; index < block.conditionalBranches.length; index++) {
      const item = block.conditionalBranches[index]!;
      const rank = index + 1;
      this.setBoundedMap(this.rankByDynamicId, item.dynamicId, rank);
      this.setBoundedMap(this.previousBlockPcById, item.dynamicId, previousBlock);
      const branch: BranchInfo = {
        dynamicId: item.dynamicId,
        pc: item.pc,
        opcode: item.opcode,
        targetAddress: item.targetAddress,
        fallThroughAddress: getMips32FallThroughAddress(item.pc),
        ...(this.explicitContext || this.contextStack.length > 0
          ? { staticMetadata: { programContextId: this.explicitContext || this.contextStack.join('/') } }
          : {}),
      };
      const prediction = this.predict(branch);
      results.push({ branch, prediction, rank });
      if (this.shouldStopBlockPrediction(branch, prediction, rank)) break;
    }

    const lastBranch = results.length > 0 ? block.conditionalBranches[results.length - 1] : undefined;
    if (lastBranch) this.previousBlockLastBranchPc = pcWordAddress(lastBranch.pc);
    this.activeBlockId = '';
    this.activePreviousBlockPc = 0;
    this.activeBlockStartPc = 0;
    return results;
  }

  protected predictCore(branch: BranchInfo, history: bigint) {
    const common = this.createContext(branch, history);
    const decision = this.predictAlgorithm(common);
    const state: ResearchTagePendingState = {
      tage: common.tage,
      rank: common.rank,
      previousBlockPc: common.previousBlockPc,
      blockStartPc: common.blockStartPc,
      ...(common.registerFingerprint === undefined ? {} : { registerFingerprint: common.registerFingerprint }),
      ...(decision.algorithmState === undefined ? {} : { algorithmState: decision.algorithmState }),
    };
    return {
      taken: decision.taken,
      ...(decision.confidence === undefined ? {} : { confidence: decision.confidence }),
      state,
      debugInfo: {
        algorithm: this.metadata.id,
        selected: decision.selected,
        rank: common.rank,
        provider: common.tage.provider,
        providerCounter: common.tage.providerCounter,
        contextKey: common.contextKey,
        ...(common.pipelineStage === undefined ? {} : { pipelineStage: common.pipelineStage }),
        blockStartPc: common.blockStartPc,
        banksUsed: common.banksUsed,
        ...(common.tage.secondaryTagChecks === undefined ? {} : {
          secondaryTagChecks: common.tage.secondaryTagChecks,
          secondaryTagMatches: common.tage.secondaryTagMatches ?? 0,
        }),
        optionalInputs: {
          registerValues: common.registerFingerprint !== undefined,
          fetchBlockRank: this.rankByDynamicId.has(branch.dynamicId),
          previousBlockIdentity: common.previousBlockPc !== 0,
          callContext: common.contextKey.startsWith('ctx-') || common.contextKey.startsWith('call-'),
          cycleTiming: this.timingHintByBranch.has(branch.dynamicId),
        },
        fallback: this.getFallbackReason(common),
        ...(decision.debugInfo ?? {}),
      },
    };
  }

  protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
    const state = context.state as ResearchTagePendingState;
    this.updateSharedTAGE(state.tage, resolution.actualTaken);
    this.updateAlgorithm(state, resolution, context);
    this.clearDynamicInput(context.branch.dynamicId);
  }

  protected override recoverCore(context: PendingPredictionContext, _recovery: PredictorRecovery): void {
    this.clearDynamicInput(context.branch.dynamicId);
  }

  protected override resetCore(): void {
    this.baseCounters.fill(1);
    for (const bank of this.banks) {
      bank.tags.fill(0);
      bank.counters.fill(-1);
      bank.useful.fill(0);
      bank.valid.fill(0);
      bank.secondaryTags?.fill(0);
    }
    this.instructionByDynamicId.clear();
    this.unconditionalPath.length = 0;
    this.contextStack.length = 0;
    this.rankByDynamicId.clear();
    this.previousBlockPcById.clear();
    this.blockStartPcById.clear();
    this.timingHintByBranch.clear();
    this.pipelineStageByBranch.clear();
    this.prefetchedContexts.clear();
    this.previousBlockLastBranchPc = 0;
    this.explicitContext = '';
    this.latestCycle = 0;
    this.activeBlockId = '';
    this.activePreviousBlockPc = 0;
    this.activeBlockStartPc = 0;
    this.resetAlgorithm();
  }

  protected createContext(branch: BranchInfo, history: bigint): ResearchTageContext {
    const rank = this.rankByDynamicId.get(branch.dynamicId) ?? 1;
    const previousBlockPc = this.previousBlockPcById.get(branch.dynamicId) ?? this.activePreviousBlockPc;
    const pipelineStage = this.pipelineStageByBranch.get(branch.dynamicId);
    const registerFingerprint = this.getRegisterFingerprint(branch);
    const blockStartPc = this.blockStartPcById.get(branch.dynamicId) ?? (this.activeBlockId ? this.activeBlockStartPc : branch.pc >>> 0);
    const baseContext = { branch, history, rank, previousBlockPc, blockStartPc, contextKey: this.getContextKey(branch),
      ...(registerFingerprint === undefined ? {} : { registerFingerprint }),
      ...(pipelineStage === undefined ? {} : { pipelineStage }) };
    const banksUsed = Math.max(1, Math.min(this.banks.length, this.getBankLookupLimit(baseContext)));
    const tage = this.lookupTage(branch.pc, history, rank, previousBlockPc, blockStartPc, banksUsed);
    return { ...baseContext, banksUsed, tage };
  }

  protected getContextKey(branch: BranchInfo): string {
    const explicit = branch.staticMetadata?.programContextId;
    return explicit !== undefined
      ? `ctx-${String(explicit)}`
      : this.explicitContext
        ? `ctx-${this.explicitContext}`
        : this.contextStack.length
          ? `call-${this.contextStack.join('/')}`
          : `rcr-${this.getUnconditionalPathHash(2).toString(16)}`;
  }

  /** Exposes a bounded path fingerprint to algorithms with deeper context tiers. */
  protected getUnconditionalPathHash(depth: number): number {
    return this.unconditionalPath.slice(0, depth).reduce(
      (acc, pc, index) => hash32(acc ^ pc, index + 1),
      0,
    );
  }

  protected getRegisterFingerprint(branch: BranchInfo): number | undefined {
    // Register operands are keyed by dynamicId; a PC match never reuses stale values.
    const values = this.instructionByDynamicId.get(branch.dynamicId);
    if (values) {
      this.instructionByDynamicId.delete(branch.dynamicId);
      this.instructionByDynamicId.set(branch.dynamicId, values);
    }
    if (!values || values.length === 0) return undefined;
    return values.reduce((acc, value, index) => hash32(acc ^ value, index + 0x9e3779b9), branchPcHash(branch.pc));
  }

  protected getCycleHint(dynamicId: string): number | undefined {
    return this.timingHintByBranch.get(dynamicId);
  }

  protected getLatestCycle(): number { return this.latestCycle; }

  protected getPipelineStage(dynamicId: string): string | undefined {
    return this.pipelineStageByBranch.get(dynamicId);
  }

  protected hasFetchBlock(dynamicId: string): boolean {
    return this.rankByDynamicId.has(dynamicId);
  }

  protected hasCallContext(contextKey: string): boolean {
    return contextKey.startsWith('ctx-') || contextKey.startsWith('call-');
  }

  protected hasUnconditionalPath(): boolean { return this.unconditionalPath.length > 0; }

  protected isContextPrefetched(contextKey: string): boolean {
    return this.prefetchedContexts.has(contextKey);
  }


  private lookupTage(pc: number, history: bigint, rank: number, previousBlockPc: number, blockStartPc: number, bankLimit: number): ResearchTageToken {
    const baseIndex = this.getBaseTableIndex(pc, rank, blockStartPc);
    const basePrediction = (this.baseCounters[baseIndex] ?? 1) >= 2;
    let provider = -1;
    let providerIndex = 0;
    let providerTag = 0;
    let providerCounter = -1;
    const allocations: { index: number; tag: number; secondaryTag?: number }[] = [];
    let secondaryTagChecks = 0;
    let secondaryTagMatches = 0;

    for (let index = 0; index < Math.min(this.banks.length, bankLimit); index++) {
      const bank = this.banks[index]!;
      const folded = foldHistory(history, bank.historyLength, 16);
      const key = this.getTaggedBankKey(pc, folded, rank, previousBlockPc, index, blockStartPc);
      const entryIndex = hash32(key, 0x9e3779b9 + index * 0x45d9f3b) & bank.mask;
      const tag = hash32(key ^ (folded << 1), 0x85ebca6b + index * 0x27d4eb2d) & this.tagMask;
      const secondaryTag = this.getTaggedBankSecondaryTag(pc, previousBlockPc, rank, index);
      allocations.push({ index: entryIndex, tag, ...(secondaryTag === undefined ? {} : { secondaryTag }) });
      if (bank.secondaryTags !== undefined) secondaryTagChecks++;
      const primaryTagMatches = bank.valid[entryIndex] === 1 && bank.tags[entryIndex] === tag;
      const secondaryTagMatchesEntry = bank.secondaryTags === undefined
        || (secondaryTag !== undefined && bank.secondaryTags[entryIndex] === secondaryTag);
      if (primaryTagMatches && bank.secondaryTags !== undefined && secondaryTagMatchesEntry) secondaryTagMatches++;
      if (primaryTagMatches && secondaryTagMatchesEntry) {
        provider = index;
        providerIndex = entryIndex;
        providerTag = tag;
        providerCounter = bank.counters[entryIndex] ?? -1;
      }
    }

    const score = provider >= 0 ? providerCounter : (basePrediction ? 2 : -2);
    return {
      baseIndex, basePrediction, provider, providerIndex, providerTag,
      providerPrediction: provider >= 0 ? counterPredictsTaken(providerCounter) : basePrediction,
      providerCounter, score, allocations,
      ...(secondaryTagChecks > 0 ? { secondaryTagChecks, secondaryTagMatches } : {}),
    };
  }

  protected updateSharedTAGE(token: ResearchTageToken, actual: boolean): void {
    const base = this.baseCounters[token.baseIndex] ?? 1;
    this.baseCounters[token.baseIndex] = saturatingUnsigned(base + (actual ? 1 : -1));
    if (token.provider >= 0) {
      const bank = this.banks[token.provider]!;
      const old = bank.counters[token.providerIndex] ?? -1;
      bank.counters[token.providerIndex] = saturatingSigned(old + (actual ? 1 : -1));
      if (token.providerPrediction === actual) bank.useful[token.providerIndex] = saturatingUnsigned((bank.useful[token.providerIndex] ?? 0) + 1, 3);
      else bank.useful[token.providerIndex] = saturatingUnsigned((bank.useful[token.providerIndex] ?? 0) - 1, 3);
    }
    if (token.providerPrediction !== actual) {
      let allocated = false;
      for (let candidate = token.provider + 1; candidate < this.banks.length; candidate++) {
        const bank = this.banks[candidate]!;
        const location = token.allocations[candidate];
        if (!location) continue;
        if (!bank.valid[location.index] || bank.useful[location.index] === 0) {
          bank.tags[location.index] = location.tag;
          if (bank.secondaryTags !== undefined && location.secondaryTag !== undefined) {
            bank.secondaryTags[location.index] = location.secondaryTag;
          }
          bank.counters[location.index] = actual ? 0 : -1;
          bank.useful[location.index] = 0;
          bank.valid[location.index] = 1;
          allocated = true;
          break;
        }
      }
      if (!allocated && this.banks.length > 0) {
        const victim = this.banks[0]!;
        const location = token.allocations[0];
        if (location) victim.useful[location.index] = saturatingUnsigned((victim.useful[location.index] ?? 0) - 1, 3);
      }
    }
  }

  protected getCurrentPreviousBlockPc(dynamicId: string): number {
    return this.previousBlockPcById.get(dynamicId) ?? 0;
  }

  protected getCurrentRank(dynamicId: string): number {
    return this.rankByDynamicId.get(dynamicId) ?? 1;
  }

  protected getBlockActive(): boolean { return this.activeBlockId !== ''; }

  private pushUnconditionalPath(pc: number): void {
    this.unconditionalPath.unshift(pcWordAddress(pc));
    if (this.unconditionalPath.length > 64) this.unconditionalPath.length = 64;
  }

  private setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V): void {
    map.delete(key);
    map.set(key, value);
    while (map.size > this.maximumPendingInputEntries) {
      const oldest = map.keys().next().value as K | undefined;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  private clearDynamicInput(dynamicId: string): void {
    this.rankByDynamicId.delete(dynamicId);
    this.previousBlockPcById.delete(dynamicId);
    this.timingHintByBranch.delete(dynamicId);
    this.pipelineStageByBranch.delete(dynamicId);
    this.instructionByDynamicId.delete(dynamicId);
  }
}
