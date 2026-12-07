/**
 * CBP2025 Seznec TAGE-SC auxiliary history state.
 *
 * This is a TypeScript port of the history-update portion of the public
 * `seznec_cbp2025.h` author artifact. It tracks the 5-bit-per-branch TAGE
 * history stream, path/block histories, regional IMLI counters and the four
 * local-history families. It deliberately does not own TAGE or SC table state; those tables are
 * maintained by the separate CBP2025TAGECore and
 * CBP2025StatisticalCorrector modules.
 */
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { NonConditionalControlFlowEvent } from '../../../core/types/ControlFlowEvent.js';
import { getMips32FallThroughAddress } from '../../../core/types/BranchInfo.js';
import { getCBP2025TAGEHistoryLengths } from './CBP2025TAGECore.js';
import type { CBP2025FoldedTAGEHistory } from './CBP2025TAGECore.js';

const U64_MASK = (1n << 64n) - 1n;
const TAGE_PATH_HISTORY_MASK = (1n << 27n) - 1n;
const TAGE_HISTORY_MASK = (1n << 5000n) - 1n;
const IMLI_MAX = (1 << 11) - 1;
const EVENT_ID_WINDOW = 4096;
const TAGE_HISTORY_LENGTHS = getCBP2025TAGEHistoryLengths();

function updateFoldedCounter(current: number, incoming: number, outgoing: number, originalLength: number, compressedLength: number): number {
  const outPoint = originalLength % compressedLength;
  let next = ((current << 1) ^ incoming) >>> 0;
  next ^= outgoing << outPoint;
  next ^= next >>> compressedLength;
  return next & ((1 << compressedLength) - 1);
}

function copyFoldedHistory(source: CBP2025FoldedTAGEHistory): CBP2025FoldedTAGEHistory {
  return { index: [...source.index], tag13: [...source.tag13], tag14: [...source.tag14] };
}

function wrap64(value: bigint): bigint {
  return value & U64_MASK;
}

/** Convert the source's signed 32-bit `int GH` to its uint64_t call value. */
function wrapSigned32AsUint64(value: bigint): bigint {
  return BigInt.asUintN(64, BigInt.asIntN(32, value));
}

function localIndex(pcWord: number): number {
  return (pcWord ^ (pcWord >>> 2)) & 127;
}

function secondLocalIndex(pcWord: number): number {
  return (pcWord ^ (pcWord >>> 5)) & 31;
}

function thirdLocalIndex(pcWord: number): number {
  return (pcWord ^ (pcWord >>> 5)) & 31;
}

function fourthLocalIndex(pcWord: number): number {
  return (pcWord ^ (pcWord >>> 3)) & 15;
}

export interface CBP2025HistoryFeatures {
  readonly globalFeatureHistory: bigint;
  readonly forwardPathHistory: bigint;
  readonly backwardPathHistory: bigint;
  readonly pathBlockHistory: bigint;
  readonly tagePathHistory: bigint;
  readonly tageDirectionHistory: bigint;
  readonly tageHistoryCursor: number;
  readonly tageFoldedHistory: CBP2025FoldedTAGEHistory;
  readonly branchImli64: number;
  readonly targetImli64: number;
  readonly branchImli4: number;
  readonly targetImli4: number;
  readonly fallbackBranchImli64: number;
  readonly fallbackTargetImli64: number;
  readonly fallbackBranchImli4: number;
  readonly fallbackTargetImli4: number;
  readonly localHistory: bigint;
  readonly basicBlockHistory: bigint;
  readonly localHistoryWithPc: bigint;
  readonly localHistoryWithGlobal: bigint;
  readonly currentBasicBlockWordAddress: number;
}

export interface CBP2025HistorySnapshot {
  readonly globalFeatureHistory: bigint;
  readonly forwardPathHistory: bigint;
  readonly backwardPathHistory: bigint;
  readonly pathBlockHistory: bigint;
  readonly tagePathHistory: bigint;
  readonly previousPathRegion: number;
  readonly lastBackTargetRegion64: number;
  readonly lastBackBranchRegion64: number;
  readonly lastBackTargetAddress4: number;
  readonly lastBackBranchAddress4: number;
  readonly currentBasicBlockWordAddress: number;
  readonly branchImli64: number;
  readonly targetImli64: number;
  readonly branchImli4: number;
  readonly targetImli4: number;
  readonly localHistories: readonly bigint[];
  readonly basicBlockHistories: readonly bigint[];
  readonly localHistoriesWithPc: readonly bigint[];
  readonly localHistoriesWithGlobal: readonly bigint[];
  readonly tageDirectionHistory: bigint;
  readonly tageHistoryCursor: number;
  readonly tageFoldedHistory: CBP2025FoldedTAGEHistory;
  readonly eventIds: readonly string[];
}

/**
 * Stateful implementation of the CBP2025 history-update equations.
 * Conditional branches are appended speculatively by TAGEVariantPredictor;
 * non-conditional events are supplied through `observeControlFlow`.
 */
export class CBP2025HistoryState {
  private globalFeatureHistory = 0n;
  private forwardPathHistory = 0n;
  private backwardPathHistory = 0n;
  private pathBlockHistory = 0n;
  private tagePathHistory = 0n;
  private previousPathRegion = 0;
  private lastBackTargetRegion64 = 0;
  private lastBackBranchRegion64 = 0;
  private lastBackTargetAddress4 = 0;
  private lastBackBranchAddress4 = 0;
  private currentBasicBlockWordAddress = 0;
  private branchImli64 = 0;
  private targetImli64 = 0;
  private branchImli4 = 0;
  private targetImli4 = 0;
  private readonly localHistories = Array<bigint>(128).fill(0n);
  private readonly basicBlockHistories = Array<bigint>(32).fill(0n);
  private readonly localHistoriesWithPc = Array<bigint>(32).fill(0n);
  private readonly localHistoriesWithGlobal = Array<bigint>(16).fill(0n);
  private tageDirectionHistory = 0n;
  private tageHistoryCursor = 0;
  private readonly tageFoldedHistory: { index: number[]; tag13: number[]; tag14: number[] } = {
    index: Array<number>(28).fill(0),
    tag13: Array<number>(28).fill(0),
    tag14: Array<number>(28).fill(0),
  };
  private eventIds: string[] = [];
  private readonly eventIdSet = new Set<string>();

  snapshot(): CBP2025HistorySnapshot {
    return {
      globalFeatureHistory: this.globalFeatureHistory,
      forwardPathHistory: this.forwardPathHistory,
      backwardPathHistory: this.backwardPathHistory,
      pathBlockHistory: this.pathBlockHistory,
      tagePathHistory: this.tagePathHistory,
      previousPathRegion: this.previousPathRegion,
      lastBackTargetRegion64: this.lastBackTargetRegion64,
      lastBackBranchRegion64: this.lastBackBranchRegion64,
      lastBackTargetAddress4: this.lastBackTargetAddress4,
      lastBackBranchAddress4: this.lastBackBranchAddress4,
      currentBasicBlockWordAddress: this.currentBasicBlockWordAddress,
      branchImli64: this.branchImli64,
      targetImli64: this.targetImli64,
      branchImli4: this.branchImli4,
      targetImli4: this.targetImli4,
      localHistories: [...this.localHistories],
      basicBlockHistories: [...this.basicBlockHistories],
      localHistoriesWithPc: [...this.localHistoriesWithPc],
      localHistoriesWithGlobal: [...this.localHistoriesWithGlobal],
      tageDirectionHistory: this.tageDirectionHistory,
      tageHistoryCursor: this.tageHistoryCursor,
      tageFoldedHistory: copyFoldedHistory(this.tageFoldedHistory),
      eventIds: [...this.eventIds],
    };
  }

  restore(snapshot: CBP2025HistorySnapshot): void {
    this.globalFeatureHistory = snapshot.globalFeatureHistory;
    this.forwardPathHistory = snapshot.forwardPathHistory;
    this.backwardPathHistory = snapshot.backwardPathHistory;
    this.pathBlockHistory = snapshot.pathBlockHistory;
    this.tagePathHistory = snapshot.tagePathHistory;
    this.previousPathRegion = snapshot.previousPathRegion;
    this.lastBackTargetRegion64 = snapshot.lastBackTargetRegion64;
    this.lastBackBranchRegion64 = snapshot.lastBackBranchRegion64;
    this.lastBackTargetAddress4 = snapshot.lastBackTargetAddress4;
    this.lastBackBranchAddress4 = snapshot.lastBackBranchAddress4;
    this.currentBasicBlockWordAddress = snapshot.currentBasicBlockWordAddress;
    this.branchImli64 = snapshot.branchImli64;
    this.targetImli64 = snapshot.targetImli64;
    this.branchImli4 = snapshot.branchImli4;
    this.targetImli4 = snapshot.targetImli4;
    this.copyHistory(snapshot.localHistories, this.localHistories);
    this.copyHistory(snapshot.basicBlockHistories, this.basicBlockHistories);
    this.copyHistory(snapshot.localHistoriesWithPc, this.localHistoriesWithPc);
    this.copyHistory(snapshot.localHistoriesWithGlobal, this.localHistoriesWithGlobal);
    this.tageDirectionHistory = snapshot.tageDirectionHistory;
    this.tageHistoryCursor = snapshot.tageHistoryCursor;
    this.copyFoldedHistory(snapshot.tageFoldedHistory);
    this.eventIds = [...snapshot.eventIds];
    this.eventIdSet.clear();
    for (const id of this.eventIds) this.eventIdSet.add(id);
  }

  observeNonConditional(event: NonConditionalControlFlowEvent): void {
    this.validateDynamicId(event.dynamicId);
    this.validateAddress(event.pc, 'event.pc');
    this.validateAddress(event.nextAddress, 'event.nextAddress');
    if (!['direct', 'indirect', 'return'].includes(event.kind)) {
      throw new TypeError('Control-flow event kind must be direct, indirect or return.');
    }
    this.ensureNewEvent(event.dynamicId);
    this.updateHistory(event.pc, event.nextAddress, true, false, event.kind !== 'direct');
    this.rememberEvent(event.dynamicId);
  }

  observeConditional(branch: BranchInfo, taken: boolean): void {
    this.validateDynamicId(branch.dynamicId);
    this.validateAddress(branch.pc, 'branch.pc');
    this.validateAddress(branch.targetAddress, 'branch.targetAddress');
    this.ensureNewEvent(branch.dynamicId);
    const nextAddress = taken ? branch.targetAddress : getMips32FallThroughAddress(branch.pc);
    this.updateHistory(branch.pc, nextAddress, taken, true, false);
    this.rememberEvent(branch.dynamicId);
  }

  /**
   * Builds the reference simulator's post-resolution active history without
   * mutating the engine's speculative history. Seznec's reference.cpp calls
   * history_update(actual) before update(), and MYRANDOM() consumes this
   * post-event PHIST/PTGHIST while predictor indices/tags still come from the
   * prediction-time checkpoint.
   */
  featuresAfterResolvedConditional(
    checkpoint: CBP2025HistorySnapshot,
    branch: BranchInfo,
    actualTaken: boolean,
  ): CBP2025HistoryFeatures {
    const resolved = new CBP2025HistoryState();
    resolved.restore(checkpoint);
    resolved.observeConditional(branch, actualTaken);
    return resolved.features(branch.pc);
  }

  features(pc: number): CBP2025HistoryFeatures {
    const pcWord = (pc >>> 2) >>> 0;
    const branchImli64 = this.branchImli64;
    const targetImli64 = this.targetImli64;
    const branchImli4 = this.branchImli4;
    const targetImli4 = this.targetImli4;
    return {
      globalFeatureHistory: this.globalFeatureHistory,
      forwardPathHistory: this.forwardPathHistory,
      backwardPathHistory: this.backwardPathHistory,
      pathBlockHistory: this.pathBlockHistory,
      tagePathHistory: this.tagePathHistory,
      tageDirectionHistory: this.tageDirectionHistory,
      tageHistoryCursor: this.tageHistoryCursor,
      tageFoldedHistory: copyFoldedHistory(this.tageFoldedHistory),
      branchImli64,
      targetImli64,
      branchImli4,
      targetImli4,
      fallbackBranchImli64: branchImli64 === 0 ? Number(this.forwardPathHistory & 63n) : branchImli64,
      fallbackTargetImli64: targetImli64 === 0 || branchImli64 === targetImli64 ? Number(this.backwardPathHistory & 63n) : targetImli64,
      fallbackBranchImli4: branchImli4 === 0 ? Number(this.forwardPathHistory & 7n) : branchImli4,
      fallbackTargetImli4: targetImli4 === 0 || branchImli4 === targetImli4 ? Number(this.backwardPathHistory & 7n) : targetImli4,
      localHistory: this.localHistories[localIndex(pcWord)] ?? 0n,
      basicBlockHistory: this.basicBlockHistories[secondLocalIndex(this.currentBasicBlockWordAddress)] ?? 0n,
      localHistoryWithPc: this.localHistoriesWithPc[thirdLocalIndex(pcWord)] ?? 0n,
      localHistoryWithGlobal: this.localHistoriesWithGlobal[fourthLocalIndex(pcWord)] ?? 0n,
      currentBasicBlockWordAddress: this.currentBasicBlockWordAddress,
    };
  }

  reset(): void {
    this.globalFeatureHistory = 0n;
    this.forwardPathHistory = 0n;
    this.backwardPathHistory = 0n;
    this.pathBlockHistory = 0n;
    this.tagePathHistory = 0n;
    this.previousPathRegion = 0;
    this.lastBackTargetRegion64 = 0;
    this.lastBackBranchRegion64 = 0;
    this.lastBackTargetAddress4 = 0;
    this.lastBackBranchAddress4 = 0;
    this.currentBasicBlockWordAddress = 0;
    this.branchImli64 = 0;
    this.targetImli64 = 0;
    this.branchImli4 = 0;
    this.targetImli4 = 0;
    this.localHistories.fill(0n);
    this.basicBlockHistories.fill(0n);
    this.localHistoriesWithPc.fill(0n);
    this.localHistoriesWithGlobal.fill(0n);
    this.tageDirectionHistory = 0n;
    this.tageHistoryCursor = 0;
    this.tageFoldedHistory.index.fill(0);
    this.tageFoldedHistory.tag13.fill(0);
    this.tageFoldedHistory.tag14.fill(0);
    this.eventIds = [];
    this.eventIdSet.clear();
  }

  private updateHistory(pc: number, nextAddress: number, taken: boolean, conditional: boolean, indirectOrReturn: boolean): void {
    const pcWord = (pc >>> 2) >>> 0;
    const nextWord = (nextAddress >>> 2) >>> 0;

    // The author implementation folds both direction and successor-address
    // information into GH for taken/backward transfers.
    // The author declares GH as a signed C++ `int` (32 bits), then passes it
    // to Gpredict as uint64_t. Preserve both the 32-bit update wrap and the
    // subsequent signed-to-unsigned 64-bit conversion.
    const gh32 = BigInt.asUintN(32, this.globalFeatureHistory);
    if (taken || pc > nextAddress) {
      const withBranchPc = BigInt.asUintN(32, (gh32 << 1n) ^ BigInt(pcWord));
      const withSecondShift = BigInt.asUintN(32, withBranchPc << 1n);
      const successor = BigInt(((nextAddress >>> 4) ^ (nextAddress >>> 2)) >>> 0);
      this.globalFeatureHistory = wrapSigned32AsUint64(withSecondShift ^ successor);
    } else {
      this.globalFeatureHistory = wrapSigned32AsUint64(gh32 << 1n);
    }

    if (conditional) {
      const local = localIndex(pcWord);
      const basicBlock = secondLocalIndex(this.currentBasicBlockWordAddress);
      const localPc = thirdLocalIndex(pcWord);
      const localGlobal = fourthLocalIndex(pcWord);
      this.localHistories[local] = wrap64((this.localHistories[local]! << 1n) | BigInt(Number(taken)));
      this.basicBlockHistories[basicBlock] = wrap64((this.basicBlockHistories[basicBlock]! << 1n) | BigInt(Number(taken)));
      this.localHistoriesWithPc[localPc] = wrap64(
        ((this.localHistoriesWithPc[localPc]! << 1n) | BigInt(Number(taken))) ^ BigInt(pcWord & 15),
      );
      const globalTwoBits = Number((this.globalFeatureHistory >> 2n) & 3n);
      this.localHistoriesWithGlobal[localGlobal] = wrap64(
        (this.localHistoriesWithGlobal[localGlobal]! << 3n)
        | BigInt((globalTwoBits << 1) | Number(taken)),
      );
    }

    if (taken) this.currentBasicBlockWordAddress = nextWord;

    if (taken && nextAddress > pc) {
      // The author expression uses the byte-addressed PCBRANCH here, not
      // the word-addressed PCBR used by the TAGE history equations above.
      this.forwardPathHistory = wrap64(
        (this.forwardPathHistory << 3n) ^ BigInt(nextWord) ^ BigInt(pc >>> 1),
      );
    }

    if (!indirectOrReturn && taken && nextAddress < pc) {
      const targetRegion64 = ((nextAddress & 0xffff) >>> 6) >>> 0;
      const branchRegion64 = ((pc & 0xffff) >>> 6) >>> 0;
      const targetAddress4 = (nextAddress & 0xffff) >>> 0;
      const branchAddress4 = (pc & 0xffff) >>> 0;

      this.targetImli64 = targetRegion64 === this.lastBackTargetRegion64
        ? Math.min(IMLI_MAX, this.targetImli64 + 1) : 0;
      this.branchImli64 = branchRegion64 === this.lastBackBranchRegion64
        ? Math.min(IMLI_MAX, this.branchImli64 + 1) : 0;
      this.lastBackTargetRegion64 = targetRegion64;
      this.lastBackBranchRegion64 = branchRegion64;

      if (targetAddress4 === this.lastBackTargetAddress4) {
        this.targetImli4 = Math.min(IMLI_MAX, this.targetImli4 + 1);
      } else {
        this.backwardPathHistory = wrap64((this.backwardPathHistory << 1n) ^ BigInt(this.lastBackTargetAddress4));
        this.targetImli4 = 0;
      }
      if (branchAddress4 === this.lastBackBranchAddress4) {
        this.branchImli4 = Math.min(IMLI_MAX, this.branchImli4 + 1);
      } else {
        this.backwardPathHistory = wrap64((this.backwardPathHistory << 1n) ^ BigInt(this.lastBackBranchAddress4));
        this.branchImli4 = 0;
      }
      this.lastBackTargetAddress4 = targetAddress4;
      this.lastBackBranchAddress4 = branchAddress4;
    } else if (indirectOrReturn) {
      this.targetImli64 = 0;
      this.branchImli64 = 0;
      this.targetImli4 = 0;
      this.branchImli4 = 0;
    }

    const nextRegion = nextAddress >>> 8;
    if (nextRegion !== this.previousPathRegion) {
      // PHIST in the CBP-2025 author code records 256-byte regions only.
      this.pathBlockHistory = wrap64((this.pathBlockHistory << 1n) ^ BigInt(nextRegion));
      this.previousPathRegion = nextRegion;
    }

    let directionBits = (pcWord ^ (pcWord >>> 2) ^ (pcWord >>> 4) ^ (nextAddress >>> 1) ^ Number(taken)) >>> 0;
    const path = ((pcWord ^ (pcWord >>> 2)) ^ (nextAddress >>> 3)) >>> 0;
    // TAGE's 27-bit path history is a separate stream from PHIST.
    this.tagePathHistory = ((this.tagePathHistory << 5n) ^ BigInt(path)) & TAGE_PATH_HISTORY_MASK;
    for (let index = 0; index < 5; index++) {
      const incoming = directionBits & 1;
      const previousHistory = this.tageDirectionHistory;
      for (let bank = 0; bank < TAGE_HISTORY_LENGTHS.length; bank++) {
        const originalLength = TAGE_HISTORY_LENGTHS[bank]!;
        const outgoing = Number((previousHistory >> BigInt(originalLength - 1)) & 1n);
        this.tageFoldedHistory.index[bank] = updateFoldedCounter(
          this.tageFoldedHistory.index[bank]!, incoming, outgoing, originalLength, 23,
        );
        this.tageFoldedHistory.tag13[bank] = updateFoldedCounter(
          this.tageFoldedHistory.tag13[bank]!, incoming, outgoing, originalLength, 13,
        );
        this.tageFoldedHistory.tag14[bank] = updateFoldedCounter(
          this.tageFoldedHistory.tag14[bank]!, incoming, outgoing, originalLength, 14,
        );
      }
      this.tageDirectionHistory = ((previousHistory << 1n) | BigInt(incoming)) & TAGE_HISTORY_MASK;
      directionBits >>>= 1;
      this.tageHistoryCursor--;
    }
  }

  private copyFoldedHistory(source: CBP2025FoldedTAGEHistory): void {
    if (source.index.length !== 28 || source.tag13.length !== 28 || source.tag14.length !== 28) {
      throw new RangeError('CBP-2025 folded-history snapshot has incompatible bank geometry.');
    }
    for (let bank = 0; bank < 28; bank++) {
      this.tageFoldedHistory.index[bank] = source.index[bank]!;
      this.tageFoldedHistory.tag13[bank] = source.tag13[bank]!;
      this.tageFoldedHistory.tag14[bank] = source.tag14[bank]!;
    }
  }

  private copyHistory(source: readonly bigint[], target: bigint[]): void {
    if (source.length !== target.length) throw new RangeError('History snapshot has incompatible geometry.');
    for (let index = 0; index < target.length; index++) target[index] = source[index]!;
  }

  private ensureNewEvent(dynamicId: string): void {
    if (this.eventIdSet.has(dynamicId)) throw new Error(`Duplicate control-flow event ID: ${dynamicId}`);
  }

  private rememberEvent(dynamicId: string): void {
    this.eventIds.push(dynamicId);
    this.eventIdSet.add(dynamicId);
    if (this.eventIds.length > EVENT_ID_WINDOW) {
      const removed = this.eventIds.shift();
      if (removed !== undefined) this.eventIdSet.delete(removed);
    }
  }

  private validateDynamicId(value: string): void {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new TypeError('Control-flow dynamicId must be a non-empty string.');
    }
  }

  private validateAddress(value: number, name: string): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
      throw new RangeError(`${name} must be an unsigned 32-bit address.`);
    }
  }
}
