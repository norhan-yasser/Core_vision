/**
 * Tagged Branch History Table.
 *
 * Models the finite per-address BHT used by Yeh and Patt's practical PAg/PAp
 * configurations: low address bits select a set, the remaining word-address
 * bits are stored as a tag, and exact LRU selects a victim within each set.
 */
import { maskForBits, pcWordAddress } from '../../utils/BitUtils.js';
import { PackedCounterTable } from '../counters/PackedCounterTable.js';

/** One resident static-branch record in a tagged BHT. */
export interface TaggedBranchHistoryEntry {
  readonly tag: number;
  history: bigint;
  lastUsed: number;
  privatePatternTable?: PackedCounterTable;
}

/** Result of a BHT lookup, including allocation and replacement information. */
export interface TaggedBranchHistoryLookup {
  readonly entry: TaggedBranchHistoryEntry;
  readonly entryIndex: number;
  readonly tag: number;
  readonly miss: boolean;
}

/** Snapshot retains PHT objects while restoring tag/history/LRU placement. */
export interface TaggedBranchHistorySnapshot {
  readonly entries: readonly (TaggedBranchHistoryEntry | undefined)[];
  readonly clock: number;
}

/** Finite tagged, set-associative BHT with exact LRU replacement. */
export class TaggedBranchHistoryTable {
  readonly entries: number;
  readonly associativity: number;
  readonly historyBits: number;
  private readonly setCount: number;
  private readonly setMask: number;
  private readonly historyMask: bigint;
  private readonly initialHistory: bigint;
  private readonly entriesByWay: Array<TaggedBranchHistoryEntry | undefined>;
  private clock = 0;
  private readonly createPrivatePatternTable: (() => PackedCounterTable) | undefined;

  constructor(options: {
    entries: number;
    associativity: number;
    historyBits: number;
    initialHistory?: 'zeros' | 'ones';
    createPrivatePatternTable?: () => PackedCounterTable;
  }) {
    const { entries, associativity, historyBits } = options;
    if (!Number.isSafeInteger(entries) || entries < 1 || (entries & (entries - 1)) !== 0) {
      throw new RangeError('BHT entries must be a positive power of two.');
    }
    if (!Number.isSafeInteger(associativity) || associativity < 1 || (associativity & (associativity - 1)) !== 0 || associativity > entries) {
      throw new RangeError('BHT associativity must be a power of two no larger than the entry count.');
    }
    if (!Number.isInteger(historyBits) || historyBits < 1 || historyBits > 32) {
      throw new RangeError('BHT historyBits must be between 1 and 32.');
    }
    this.entries = entries;
    this.associativity = associativity;
    this.historyBits = historyBits;
    this.setCount = entries / associativity;
    this.setMask = this.setCount - 1;
    this.historyMask = maskForBits(historyBits);
    this.initialHistory = options.initialHistory === 'zeros' ? 0n : this.historyMask;
    this.entriesByWay = new Array(entries);
    this.createPrivatePatternTable = options.createPrivatePatternTable;
  }

  /** Finds the matching PC tag or allocates a new record using paper reset state. */
  lookup(pc: number): TaggedBranchHistoryLookup {
    const wordAddress = pcWordAddress(pc);
    const set = wordAddress & this.setMask;
    const tag = Math.floor(wordAddress / this.setCount);
    const first = set * this.associativity;

    for (let way = 0; way < this.associativity; way += 1) {
      const entryIndex = first + way;
      const entry = this.entriesByWay[entryIndex];
      if (entry?.tag === tag) {
        entry.lastUsed = ++this.clock;
        return { entry, entryIndex, tag, miss: false };
      }
    }

    let victimIndex = first;
    let victimLastUsed = Number.POSITIVE_INFINITY;
    for (let way = 0; way < this.associativity; way += 1) {
      const entryIndex = first + way;
      const entry = this.entriesByWay[entryIndex];
      if (!entry) {
        victimIndex = entryIndex;
        victimLastUsed = Number.NEGATIVE_INFINITY;
        break;
      }
      if (entry.lastUsed < victimLastUsed) {
        victimLastUsed = entry.lastUsed;
        victimIndex = entryIndex;
      }
    }

    // Yeh and Patt explicitly state that a reallocated HRT entry retains its
    // old shift-register contents. Only a never-used physical slot receives
    // the all-ones reset value. A PAp private PHT, in contrast, belongs to the
    // newly resident branch and is freshly initialized on allocation.
    const previousEntry = this.entriesByWay[victimIndex];
    const entry: TaggedBranchHistoryEntry = {
      tag,
      history: previousEntry?.history ?? this.initialHistory,
      lastUsed: ++this.clock,
      ...(this.createPrivatePatternTable === undefined
        ? {}
        : { privatePatternTable: this.createPrivatePatternTable() }),
    };
    this.entriesByWay[victimIndex] = entry;
    return { entry, entryIndex: victimIndex, tag, miss: true };
  }

  /** Returns an entry only if its saved tag still occupies the saved slot. */
  getMatching(entryIndex: number, tag: number): TaggedBranchHistoryEntry | undefined {
    const entry = this.entriesByWay[entryIndex];
    return entry?.tag === tag ? entry : undefined;
  }

  /**
   * Shifts one branch direction into the resident per-address history.
   * History is shifted at prediction time with the predicted direction; a
   * misprediction restores the prior snapshot and shifts the actual direction.
   */
  pushHistory(entryIndex: number, tag: number, taken: boolean): void {
    const entry = this.getMatching(entryIndex, tag);
    if (!entry) return;
    entry.history = ((entry.history << 1n) | (taken ? 1n : 0n)) & this.historyMask;
  }

  /**
   * Reattaches the private PHT that was trained for a branch before recovery.
   * This is needed when recovery restores a pre-allocation BHT snapshot and
   * re-allocates the same branch after a BHT miss.
   */
  setPrivatePatternTable(entryIndex: number, tag: number, table: PackedCounterTable): void {
    const entry = this.getMatching(entryIndex, tag);
    if (!entry || this.createPrivatePatternTable === undefined) {
      throw new Error('Cannot attach a private PHT to a non-resident or non-PAp BHT entry.');
    }
    entry.privatePatternTable = table;
  }

  snapshot(): TaggedBranchHistorySnapshot {
    return {
      entries: this.entriesByWay.map((entry) => entry === undefined ? undefined : { ...entry }),
      clock: this.clock,
    };
  }

  restore(snapshot: TaggedBranchHistorySnapshot): void {
    if (!snapshot || snapshot.entries.length !== this.entries) {
      throw new RangeError('Tagged BHT snapshot size mismatch.');
    }
    this.entriesByWay.splice(
      0,
      this.entriesByWay.length,
      ...snapshot.entries.map((entry) => entry === undefined ? undefined : { ...entry }),
    );
    this.clock = snapshot.clock;
  }

  reset(): void {
    this.entriesByWay.fill(undefined);
    this.clock = 0;
  }

  get initialHistoryValue(): bigint {
    return this.initialHistory;
  }
}
