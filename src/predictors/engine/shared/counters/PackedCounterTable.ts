/**
 * Packed Counter Table.
 *
 * Stores fixed-width saturating counters at their logical hardware width rather
 * than allocating one JavaScript byte per counter. Counter widths must divide
 * one byte so that each counter remains within a single storage byte.
 */
import { assertPowerOfTwo } from '../../utils/Validation.js';

/** Compact power-of-two table of unsigned saturating counters. */
export class PackedCounterTable {
  readonly size: number;
  readonly counterBits: number;
  readonly initialValue: number;
  private readonly values: Uint8Array;
  private readonly valueMask: number;
  private readonly maxValue: number;
  private readonly countersPerByte: number;

  constructor(size: number, counterBits = 2, initialValue = 3) {
    assertPowerOfTwo(size, 'Packed counter-table size');
    if (![1, 2, 4, 8].includes(counterBits)) {
      throw new RangeError('Packed counter width must be 1, 2, 4 or 8 bits.');
    }
    this.maxValue = (1 << counterBits) - 1;
    if (!Number.isInteger(initialValue) || initialValue < 0 || initialValue > this.maxValue) {
      throw new RangeError('Initial packed-counter value is out of range.');
    }
    this.size = size;
    this.counterBits = counterBits;
    this.initialValue = initialValue;
    this.valueMask = this.maxValue;
    this.countersPerByte = 8 / counterBits;
    this.values = new Uint8Array(Math.ceil(size / this.countersPerByte));
    if (initialValue !== 0) {
      const byte = Array.from({ length: this.countersPerByte }, (_, index) =>
        (initialValue & this.valueMask) << (index * counterBits),
      ).reduce((accumulator, value) => accumulator | value, 0);
      this.values.fill(byte);
    }
  }

  read(index: number): number {
    const normalized = this.normalizeIndex(index);
    const byteIndex = Math.floor(normalized / this.countersPerByte);
    const slot = normalized % this.countersPerByte;
    return ((this.values[byteIndex] ?? 0) >> (slot * this.counterBits)) & this.valueMask;
  }

  predictsTaken(index: number): boolean {
    return this.read(index) >= (1 << (this.counterBits - 1));
  }

  update(index: number, taken: boolean): number {
    const normalized = this.normalizeIndex(index);
    const current = this.read(normalized);
    const next = taken ? Math.min(this.maxValue, current + 1) : Math.max(0, current - 1);
    this.write(normalized, next);
    return next;
  }

  set(index: number, value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > this.maxValue) {
      throw new RangeError('Packed-counter value is out of range.');
    }
    this.write(this.normalizeIndex(index), value);
  }

  reset(): void {
    this.values.fill(0);
    if (this.initialValue !== 0) {
      const byte = Array.from({ length: this.countersPerByte }, (_, index) =>
        (this.initialValue & this.valueMask) << (index * this.counterBits),
      ).reduce((accumulator, value) => accumulator | value, 0);
      this.values.fill(byte);
    }
  }

  snapshot(): Uint8Array {
    return this.values.slice();
  }

  restore(snapshot: Uint8Array): void {
    if (!(snapshot instanceof Uint8Array) || snapshot.length !== this.values.length) {
      throw new RangeError('Packed counter-table snapshot size mismatch.');
    }
    this.values.set(snapshot);
  }

  private write(index: number, value: number): void {
    const byteIndex = Math.floor(index / this.countersPerByte);
    const slot = index % this.countersPerByte;
    const shift = slot * this.counterBits;
    const mask = this.valueMask << shift;
    const oldValue = this.values[byteIndex] ?? 0;
    this.values[byteIndex] = (oldValue & ~mask) | ((value & this.valueMask) << shift);
  }

  private normalizeIndex(index: number): number {
    if (!Number.isSafeInteger(index)) throw new TypeError('Packed counter index must be a safe integer.');
    return index & (this.size - 1);
  }
}
