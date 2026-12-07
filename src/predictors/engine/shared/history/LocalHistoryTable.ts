/**
 * Local History Table.
 *
 * Maintains a bounded direction-history register for each indexed static branch address.
 */
import { maskForBits,pcWordAddress } from '../../utils/BitUtils.js';

/** Snapshot of the indexed local-history registers. */
export type LocalHistorySnapshot = ReadonlyMap<number, bigint>;

/** Maintains a bounded history register for each indexed static branch address. */
export class LocalHistoryTable {
  readonly historyBits: number;
  readonly entries: number;
  private readonly mask: bigint;
  private readonly histories = new Map<number, bigint>();

  constructor(entries = 256, historyBits = 8) {
    if (!Number.isInteger(entries) || entries < 1 || entries > 65536) throw new RangeError('entries must be 1..65536.');
    if (!Number.isInteger(historyBits) || historyBits < 1 || historyBits > 128) throw new RangeError('historyBits must be 1..128.');
    this.entries = entries;
    this.historyBits = historyBits;
    this.mask = maskForBits(historyBits);
  }
  read(pc: number): bigint { return this.histories.get(this.index(pc)) ?? 0n; }
  push(pc: number, taken: boolean): bigint {
    const index = this.index(pc);
    const next = ((this.histories.get(index) ?? 0n) << 1n | (taken ? 1n : 0n)) & this.mask;
    this.histories.set(index, next);
    return next;
  }
  snapshot(): LocalHistorySnapshot { return new Map(this.histories); }
  restore(snapshot: LocalHistorySnapshot): void {
    this.histories.clear();
    for (const [key, value] of snapshot) this.histories.set(key, value & this.mask);
  }
  reset(): void { this.histories.clear(); }
  private index(pc: number): number { return pcWordAddress(pc) % this.entries; }
}