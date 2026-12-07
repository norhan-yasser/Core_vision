/**
 * Exact geometry and history-folding primitives from Jimenez Submission 53's
 * bundled cbp2016_tage_sc_l.h (64-KiB TAGE-SC-L profile).
 *
 * This module is the first TypeScript porting layer only. It implements the
 * original history geometry, folded histories, conditional history update,
 * and TAGE bank indexes/tags. It intentionally does not yet implement the
 * TAGE tables, prediction selection, SC, loop predictor, or training policy.
 */

export const CBP2016_TAGE_SCL_64KB = Object.freeze({
  historyBanks: 36,
  bornBank: 13,
  lowBankCount: 10,
  highBankCount: 20,
  minHistory: 6,
  maxHistory: 3000,
  logTaggedTableEntries: 10,
  minTagBits: 8,
  pathHistoryBits: 27,
  bimodalLogEntries: 13,
  bimodalHysteresisShift: 2,
  historyBufferLength: 4096,
  localHistoryEntries: 256,
  secondLocalHistoryEntries: 16,
  thirdLocalHistoryEntries: 16,
  imliHistoryEntries: 256,
  imliCounterBits: 8,
  loopLogEntries: 5,
  loopWays: 4,
  loopIterationBits: 10,
  loopTagBits: 10,
  loopConfidenceBits: 4,
  loopAgeBits: 4,
  loopChooserBits: 7,
} as const);

const HISTORY_BANKS = CBP2016_TAGE_SCL_64KB.historyBanks;
const LOG_G = CBP2016_TAGE_SCL_64KB.logTaggedTableEntries;
const HISTORY_BUFFER_MASK = CBP2016_TAGE_SCL_64KB.historyBufferLength - 1;
const HISTORY_BUFFER_LENGTH = CBP2016_TAGE_SCL_64KB.historyBufferLength;
const PATH_HISTORY_MASK = (1n << BigInt(CBP2016_TAGE_SCL_64KB.pathHistoryBits)) - 1n;
const UINT64_MASK = (1n << 64n) - 1n;

export interface CBP2016TAGESCL64KBGeometry {
  readonly historyLengths: readonly number[];
  readonly noSkip: readonly boolean[];
  readonly tagWidths: readonly number[];
  readonly logTableEntries: readonly number[];
}

function buildGeometry(): CBP2016TAGESCL64KBGeometry {
  const historyLengths = new Array<number>(HISTORY_BANKS + 1).fill(0);
  historyLengths[1] = CBP2016_TAGE_SCL_64KB.minHistory;
  historyLengths[HISTORY_BANKS / 2] = CBP2016_TAGE_SCL_64KB.maxHistory;
  for (let bank = 2; bank <= HISTORY_BANKS / 2; bank += 1) {
    const exponent = (bank - 1) / ((HISTORY_BANKS / 2) - 1);
    historyLengths[bank] = Math.trunc(
      CBP2016_TAGE_SCL_64KB.minHistory
      * Math.pow(
        CBP2016_TAGE_SCL_64KB.maxHistory / CBP2016_TAGE_SCL_64KB.minHistory,
        exponent,
      ) + 0.5,
    );
  }
  for (let bank = HISTORY_BANKS; bank > 1; bank -= 1) {
    historyLengths[bank] = historyLengths[Math.trunc((bank + 1) / 2)]!;
  }

  const noSkip = new Array<boolean>(HISTORY_BANKS + 1).fill(false);
  for (let bank = 1; bank <= HISTORY_BANKS; bank += 1) {
    noSkip[bank] = ((bank - 1) & 1) !== 0
      || (bank >= 9 && bank < 23);
  }
  for (const bank of [4, HISTORY_BANKS - 2, 8, HISTORY_BANKS - 6]) noSkip[bank] = false;

  const tagWidths = new Array<number>(HISTORY_BANKS + 1).fill(0);
  const logTableEntries = new Array<number>(HISTORY_BANKS + 1).fill(0);
  for (let bank = 1; bank <= HISTORY_BANKS; bank += 1) {
    tagWidths[bank] = CBP2016_TAGE_SCL_64KB.minTagBits + 4 * Number(bank >= CBP2016_TAGE_SCL_64KB.bornBank);
    logTableEntries[bank] = LOG_G;
  }

  return Object.freeze({
    historyLengths: Object.freeze(historyLengths),
    noSkip: Object.freeze(noSkip),
    tagWidths: Object.freeze(tagWidths),
    logTableEntries: Object.freeze(logTableEntries),
  });
}

export const CBP2016_TAGESCL64KB_GEOMETRY = buildGeometry();

export interface FoldedHistoryState {
  readonly originalLength: number;
  readonly compressedLength: number;
  readonly outPoint: number;
  readonly comp: number;
}

export interface CBP2016TAGESCL64KBHistorySnapshot {
  readonly pathHistory: bigint;
  readonly historyPointer: number;
  readonly globalHistory: bigint;
  readonly imliCount: number;
  readonly directionHistory: Uint8Array;
  readonly localHistories: BigUint64Array;
  readonly secondLocalHistories: BigUint64Array;
  readonly thirdLocalHistories: BigUint64Array;
  readonly imliHistories: BigUint64Array;
  readonly folded: {
    readonly index: readonly number[];
    readonly tag0: readonly number[];
    readonly tag1: readonly number[];
  };
}

/** Exact folded_history::update() from the pinned author header. */
export class CBP2016TAGESCL64KBFoldedHistory {
  readonly originalLength: number;
  readonly compressedLength: number;
  readonly outPoint: number;
  private folded = 0;

  constructor(originalLength: number, compressedLength: number) {
    if (!Number.isInteger(originalLength) || originalLength < 1 || originalLength >= HISTORY_BUFFER_LENGTH) {
      throw new RangeError('originalLength must be an integer in [1, 4095].');
    }
    if (!Number.isInteger(compressedLength) || compressedLength < 1 || compressedLength > 30) {
      throw new RangeError('compressedLength must be an integer in [1, 30].');
    }
    this.originalLength = originalLength;
    this.compressedLength = compressedLength;
    this.outPoint = originalLength % compressedLength;
  }

  get comp(): number {
    return this.folded;
  }

  update(history: Uint8Array, pointer: number): void {
    if (history.length !== HISTORY_BUFFER_LENGTH) {
      throw new RangeError(`history must contain ${HISTORY_BUFFER_LENGTH} entries.`);
    }
    const current = history[pointer & HISTORY_BUFFER_MASK] ?? 0;
    const outgoing = history[(pointer + this.originalLength) & HISTORY_BUFFER_MASK] ?? 0;
    let value = (this.folded << 1) ^ current;
    value ^= outgoing << this.outPoint;
    value ^= value >>> this.compressedLength;
    this.folded = value & ((1 << this.compressedLength) - 1);
  }

  snapshot(): FoldedHistoryState {
    return Object.freeze({
      originalLength: this.originalLength,
      compressedLength: this.compressedLength,
      outPoint: this.outPoint,
      comp: this.folded,
    });
  }

  restore(snapshot: FoldedHistoryState): void {
    if (!snapshot || snapshot.originalLength !== this.originalLength
      || snapshot.compressedLength !== this.compressedLength
      || snapshot.outPoint !== this.outPoint
      || !Number.isInteger(snapshot.comp)
      || snapshot.comp < 0
      || snapshot.comp >= (1 << this.compressedLength)) {
      throw new RangeError('Folded-history snapshot does not match this geometry.');
    }
    this.folded = snapshot.comp;
  }
}

function createFoldedHistoryBanks(width: (bank: number) => number): CBP2016TAGESCL64KBFoldedHistory[] {
  const folds = new Array<CBP2016TAGESCL64KBFoldedHistory>(HISTORY_BANKS + 1);
  folds[0] = new CBP2016TAGESCL64KBFoldedHistory(1, 1);
  for (let bank = 1; bank <= HISTORY_BANKS; bank += 1) {
    folds[bank] = new CBP2016TAGESCL64KBFoldedHistory(
      CBP2016_TAGESCL64KB_GEOMETRY.historyLengths[bank]!,
      width(bank),
    );
  }
  return folds;
}

export interface CBP2016TAGESCL64KBIndexResult {
  readonly bimodalIndex: number;
  /** Physical interleaved-table indexes, indexed 0..36 (slot zero unused). */
  readonly taggedIndexes: readonly number[];
  /** Partial tags, indexed 0..36 (slot zero unused). */
  readonly tags: readonly number[];
}

/** Source's path-history mixing function F(). */
export function cbp2016TAGESCL64KBPathFold(
  pathHistory: bigint,
  size: number,
  bank: number,
): number {
  if (!Number.isInteger(size) || size < 1 || size > 27) throw new RangeError('size must be in [1, 27].');
  if (!Number.isInteger(bank) || bank < 1 || bank > HISTORY_BANKS) throw new RangeError('bank must be in [1, 36].');
  const mask = (1n << BigInt(size)) - 1n;
  const value = Number(pathHistory & mask);
  const maskG = (1 << LOG_G) - 1;
  const a1 = value & maskG;
  let a2 = value >>> LOG_G;
  if (bank < LOG_G) {
    a2 = (((a2 << bank) & maskG) + (a2 >>> (LOG_G - bank))) >>> 0;
  }
  let folded = (a1 ^ a2) >>> 0;
  if (bank < LOG_G) {
    folded = (((folded << bank) & maskG) + (folded >>> (LOG_G - bank))) >>> 0;
  }
  return folded;
}

/** Source's gindex() using the author's PC/path/folded-history composition. */
export function cbp2016TAGESCL64KBGIndex(
  pc: number,
  bank: number,
  pathHistory: bigint,
  foldedIndex: number,
): number {
  if (!Number.isInteger(pc) || pc < 0 || pc > 0xffffffff) throw new RangeError('pc must be an unsigned 32-bit address.');
  if (!Number.isInteger(bank) || bank < 1 || bank > HISTORY_BANKS) throw new RangeError('bank must be in [1, 36].');
  const historyLength = Math.min(CBP2016_TAGESCL64KB_GEOMETRY.historyLengths[bank]!, CBP2016_TAGE_SCL_64KB.pathHistoryBits);
  const pathFold = cbp2016TAGESCL64KBPathFold(pathHistory, historyLength, bank);
  const shift = Math.abs(LOG_G - bank) + 1;
  const mixed = ((pc >>> 0) ^ ((pc >>> 0) >>> shift) ^ foldedIndex ^ pathFold) >>> 0;
  return mixed & ((1 << LOG_G) - 1);
}

/** Source's gtag() partial-tag calculation. */
export function cbp2016TAGESCL64KBTag(
  pc: number,
  bank: number,
  foldedTag0: number,
  foldedTag1: number,
): number {
  if (!Number.isInteger(pc) || pc < 0 || pc > 0xffffffff) throw new RangeError('pc must be an unsigned 32-bit address.');
  if (!Number.isInteger(bank) || bank < 1 || bank > HISTORY_BANKS) throw new RangeError('bank must be in [1, 36].');
  const tagMask = (1 << CBP2016_TAGESCL64KB_GEOMETRY.tagWidths[bank]!) - 1;
  return ((pc >>> 0) ^ foldedTag0 ^ (foldedTag1 << 1)) & tagMask;
}

function physicalBankIndexes(pc: number, pathHistory: bigint, indexes: number[]): void {
  const bornHistoryLength = CBP2016_TAGESCL64KB_GEOMETRY.historyLengths[CBP2016_TAGE_SCL_64KB.bornBank]!;
  const lowHistoryLength = CBP2016_TAGESCL64KB_GEOMETRY.historyLengths[1]!;
  const bornMask = (1n << BigInt(bornHistoryLength)) - 1n;
  const lowMask = (1n << BigInt(lowHistoryLength)) - 1n;
  let highBank = (((pc >>> 0) ^ Number(pathHistory & bornMask)) >>> 0) % CBP2016_TAGE_SCL_64KB.highBankCount;
  for (let bank = CBP2016_TAGE_SCL_64KB.bornBank; bank <= HISTORY_BANKS; bank += 1) {
    if (!CBP2016_TAGESCL64KB_GEOMETRY.noSkip[bank]) continue;
    indexes[bank] = (indexes[bank]! + (highBank << LOG_G)) >>> 0;
    highBank = (highBank + 1) % CBP2016_TAGE_SCL_64KB.highBankCount;
  }

  let lowBank = (((pc >>> 0) ^ Number(pathHistory & lowMask)) >>> 0) % CBP2016_TAGE_SCL_64KB.lowBankCount;
  for (let bank = 1; bank < CBP2016_TAGE_SCL_64KB.bornBank; bank += 1) {
    if (!CBP2016_TAGESCL64KB_GEOMETRY.noSkip[bank]) continue;
    indexes[bank] = (indexes[bank]! + (lowBank << LOG_G)) >>> 0;
    lowBank = (lowBank + 1) % CBP2016_TAGE_SCL_64KB.lowBankCount;
  }
}

export class CBP2016TAGESCL64KBHistory {
  readonly directionHistory = new Uint8Array(HISTORY_BUFFER_LENGTH);
  readonly localHistories = new BigUint64Array(CBP2016_TAGE_SCL_64KB.localHistoryEntries);
  readonly secondLocalHistories = new BigUint64Array(CBP2016_TAGE_SCL_64KB.secondLocalHistoryEntries);
  readonly thirdLocalHistories = new BigUint64Array(CBP2016_TAGE_SCL_64KB.thirdLocalHistoryEntries);
  readonly imliHistories = new BigUint64Array(CBP2016_TAGE_SCL_64KB.imliHistoryEntries);
  private readonly foldedIndex = createFoldedHistoryBanks(() => LOG_G);
  private readonly foldedTag0 = createFoldedHistoryBanks((bank) => CBP2016_TAGESCL64KB_GEOMETRY.tagWidths[bank]!);
  private readonly foldedTag1 = createFoldedHistoryBanks((bank) => CBP2016_TAGESCL64KB_GEOMETRY.tagWidths[bank]! - 1);
  private _pathHistory = 0n;
  private _historyPointer = 0;
  private _globalHistory = 0n;
  private _imliCount = 0;

  constructor() {
    // The author initializes the secondary-local history table to 3, not zero.
    this.secondLocalHistories.fill(3n);
  }

  get pathHistory(): bigint { return this._pathHistory; }
  get historyPointer(): number { return this._historyPointer; }
  get globalHistory(): bigint { return this._globalHistory; }
  get imliCount(): number { return this._imliCount; }

  getFoldedState(): {
    readonly index: readonly number[];
    readonly tag0: readonly number[];
    readonly tag1: readonly number[];
  } {
    return Object.freeze({
      index: Object.freeze(this.foldedIndex.slice(1).map((entry) => entry.comp)),
      tag0: Object.freeze(this.foldedTag0.slice(1).map((entry) => entry.comp)),
      tag1: Object.freeze(this.foldedTag1.slice(1).map((entry) => entry.comp)),
    });
  }

  /** Compute author BI/GI/GTAG values from the current speculative history. */
  computeIndices(pc: number, historySnapshot?: CBP2016TAGESCL64KBHistorySnapshot): CBP2016TAGESCL64KBIndexResult {
    const address = pc >>> 0;
    const pathHistory = historySnapshot?.pathHistory ?? this._pathHistory;
    const indexes = new Array<number>(HISTORY_BANKS + 1).fill(0);
    const tags = new Array<number>(HISTORY_BANKS + 1).fill(0);
    for (let bank = 1; bank <= HISTORY_BANKS; bank += 2) {
      const foldedIndex = historySnapshot?.folded.index[bank - 1] ?? this.foldedIndex[bank]!.comp;
      const foldedTag0 = historySnapshot?.folded.tag0[bank - 1] ?? this.foldedTag0[bank]!.comp;
      const foldedTag1 = historySnapshot?.folded.tag1[bank - 1] ?? this.foldedTag1[bank]!.comp;
      indexes[bank] = cbp2016TAGESCL64KBGIndex(address, bank, pathHistory, foldedIndex);
      tags[bank] = cbp2016TAGESCL64KBTag(address, bank, foldedTag0, foldedTag1);
      tags[bank + 1] = tags[bank]!;
      indexes[bank + 1] = indexes[bank]! ^ (tags[bank]! & ((1 << LOG_G) - 1));
    }
    physicalBankIndexes(address, pathHistory, indexes);
    return Object.freeze({
      bimodalIndex: ((address ^ (address >>> 2)) & ((1 << CBP2016_TAGE_SCL_64KB.bimodalLogEntries) - 1)) >>> 0,
      taggedIndexes: Object.freeze(indexes),
      tags: Object.freeze(tags),
    });
  }

  /**
   * Port of the author's brtype=1 HistoryUpdate path. The loop-table training
   * side effects are intentionally not included in this first history layer.
   */
  updateConditional(pc: number, taken: boolean, nextPc: number): void {
    if (!Number.isInteger(pc) || pc < 0 || pc > 0xffffffff) throw new RangeError('pc must be an unsigned 32-bit address.');
    if (!Number.isInteger(nextPc) || nextPc < 0 || nextPc > 0xffffffff) throw new RangeError('nextPc must be an unsigned 32-bit address.');
    const address = pc >>> 0;
    const nextAddress = nextPc >>> 0;
    const takenBit = BigInt(Number(taken));

    this._globalHistory = BigInt.asUintN(64, (this._globalHistory << 1n) + (taken && nextAddress < address ? 1n : 0n));

    const localIndex = ((address ^ (address >>> 2)) & 0xff) >>> 0;
    const secondLocalIndex = ((address ^ (address >>> 5)) & 0x0f) >>> 0;
    const thirdLocalIndex = ((address ^ (address >>> 10)) & 0x0f) >>> 0;
    this.localHistories[localIndex] = BigInt.asUintN(64, (this.localHistories[localIndex] ?? 0n) * 2n + takenBit);
    this.secondLocalHistories[secondLocalIndex] = BigInt.asUintN(64,
      ((this.secondLocalHistories[secondLocalIndex] ?? 0n) * 2n + takenBit) ^ BigInt(address & 15));
    this.thirdLocalHistories[thirdLocalIndex] = BigInt.asUintN(64, (this.thirdLocalHistories[thirdLocalIndex] ?? 0n) * 2n + takenBit);

    this.imliHistories[this._imliCount] = BigInt.asUintN(64,
      (this.imliHistories[this._imliCount] ?? 0n) * 2n + takenBit);
    if (nextAddress < address) {
      this._imliCount = taken
        ? Math.min((1 << CBP2016_TAGE_SCL_64KB.imliCounterBits) - 1, this._imliCount + 1)
        : 0;
    }

    this.updatePathHistory(address, taken, 2);
  }

  /**
   * Port of Submission 53 TrackOtherInst / HistoryUpdate for nonconditional
   * control transfers. Direct transfers append two path-history bits; indirect
   * transfers, indirect calls and returns append three. They do not update the
   * conditional GHR, local histories or IMLI counters.
   */
  updateUnconditional(pc: number, taken: boolean, nextPc: number, indirect: boolean): void {
    if (!Number.isInteger(pc) || pc < 0 || pc > 0xffffffff) throw new RangeError('pc must be an unsigned 32-bit address.');
    if (!Number.isInteger(nextPc) || nextPc < 0 || nextPc > 0xffffffff) throw new RangeError('nextPc must be an unsigned 32-bit address.');
    this.updatePathHistory(pc >>> 0, taken, indirect ? 3 : 2);
  }

  private updatePathHistory(address: number, taken: boolean, iterations: 2 | 3): void {
    let directionBits = ((address ^ (address >>> 2)) ^ Number(taken)) | 0;
    let pathBits = (address ^ (address >>> 2) ^ (address >>> 4)) | 0;
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      const direction = directionBits & 1;
      directionBits >>= 1;
      const pathBit = pathBits & 127;
      pathBits >>= 1;
      this._historyPointer -= 1;
      this.directionHistory[this._historyPointer & HISTORY_BUFFER_MASK] = direction;
      this._pathHistory = ((this._pathHistory << 1n) ^ BigInt(pathBit)) & UINT64_MASK;
      for (let bank = 1; bank <= HISTORY_BANKS; bank += 1) {
        this.foldedIndex[bank]!.update(this.directionHistory, this._historyPointer);
        this.foldedTag0[bank]!.update(this.directionHistory, this._historyPointer);
        this.foldedTag1[bank]!.update(this.directionHistory, this._historyPointer);
      }
    }
    this._pathHistory &= PATH_HISTORY_MASK;
  }

  snapshot(): CBP2016TAGESCL64KBHistorySnapshot {
    return Object.freeze({
      pathHistory: this._pathHistory,
      historyPointer: this._historyPointer,
      globalHistory: this._globalHistory,
      imliCount: this._imliCount,
      directionHistory: this.directionHistory.slice(),
      localHistories: this.localHistories.slice(),
      secondLocalHistories: this.secondLocalHistories.slice(),
      thirdLocalHistories: this.thirdLocalHistories.slice(),
      imliHistories: this.imliHistories.slice(),
      folded: this.getFoldedState(),
    });
  }

  /** Restore all mutable conditional-history state from a validated checkpoint. */
  restore(snapshot: CBP2016TAGESCL64KBHistorySnapshot): void {
    if (!snapshot || typeof snapshot.pathHistory !== 'bigint'
      || snapshot.pathHistory < 0n || snapshot.pathHistory > PATH_HISTORY_MASK
      || !Number.isInteger(snapshot.historyPointer)
      || typeof snapshot.globalHistory !== 'bigint'
      || snapshot.globalHistory < 0n || snapshot.globalHistory > UINT64_MASK
      || !Number.isInteger(snapshot.imliCount)
      || snapshot.imliCount < 0 || snapshot.imliCount >= CBP2016_TAGE_SCL_64KB.imliHistoryEntries
      || !(snapshot.directionHistory instanceof Uint8Array) || snapshot.directionHistory.length !== HISTORY_BUFFER_LENGTH
      || !(snapshot.localHistories instanceof BigUint64Array) || snapshot.localHistories.length !== this.localHistories.length
      || !(snapshot.secondLocalHistories instanceof BigUint64Array) || snapshot.secondLocalHistories.length !== this.secondLocalHistories.length
      || !(snapshot.thirdLocalHistories instanceof BigUint64Array) || snapshot.thirdLocalHistories.length !== this.thirdLocalHistories.length
      || !(snapshot.imliHistories instanceof BigUint64Array) || snapshot.imliHistories.length !== this.imliHistories.length
      || !snapshot.folded
      || snapshot.folded.index.length !== HISTORY_BANKS
      || snapshot.folded.tag0.length !== HISTORY_BANKS
      || snapshot.folded.tag1.length !== HISTORY_BANKS) {
      throw new RangeError('TAGE-SC-L history checkpoint has an invalid shape or field.');
    }
    for (let index = 0; index < HISTORY_BUFFER_LENGTH; index++) {
      if ((snapshot.directionHistory[index] ?? 0) > 1) throw new RangeError('Direction-history entries must be bits.');
    }
    this.directionHistory.set(snapshot.directionHistory);
    this.localHistories.set(snapshot.localHistories);
    this.secondLocalHistories.set(snapshot.secondLocalHistories);
    this.thirdLocalHistories.set(snapshot.thirdLocalHistories);
    this.imliHistories.set(snapshot.imliHistories);
    this._pathHistory = snapshot.pathHistory;
    this._historyPointer = snapshot.historyPointer;
    this._globalHistory = snapshot.globalHistory;
    this._imliCount = snapshot.imliCount;
    for (let bank = 1; bank <= HISTORY_BANKS; bank++) {
      this.foldedIndex[bank]!.restore({
        originalLength: this.foldedIndex[bank]!.originalLength,
        compressedLength: this.foldedIndex[bank]!.compressedLength,
        outPoint: this.foldedIndex[bank]!.outPoint,
        comp: snapshot.folded.index[bank - 1]!,
      });
      this.foldedTag0[bank]!.restore({
        originalLength: this.foldedTag0[bank]!.originalLength,
        compressedLength: this.foldedTag0[bank]!.compressedLength,
        outPoint: this.foldedTag0[bank]!.outPoint,
        comp: snapshot.folded.tag0[bank - 1]!,
      });
      this.foldedTag1[bank]!.restore({
        originalLength: this.foldedTag1[bank]!.originalLength,
        compressedLength: this.foldedTag1[bank]!.compressedLength,
        outPoint: this.foldedTag1[bank]!.outPoint,
        comp: snapshot.folded.tag1[bank - 1]!,
      });
    }
  }
}
