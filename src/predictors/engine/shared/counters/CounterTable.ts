/**
 * Counter Table.
 *
 * Stores fixed-width saturating counters in a compact typed array and supports snapshots for state inspection or restoration.
 */
import { assertPowerOfTwo } from '../../utils/Validation.js';
import { SaturatingCounter } from './SaturatingCounter.js';

/**
 * Compact table of fixed-width saturating counters.
 * Entries are indexed by a power-of-two mask and stored in a Uint8Array.
 */
export class CounterTable {
  readonly size: number;
  readonly counterBits: number;
  private readonly values: Uint8Array;
  private readonly initialValue: number;

  constructor(size = 256, counterBits = 2, initialValue = 1) {
    assertPowerOfTwo(size, 'Table size');
    if (!Number.isInteger(counterBits) || counterBits < 1 || counterBits > 8) throw new RangeError('counterBits must be 1..8.');
    const max = (1 << counterBits) - 1;
    if (!Number.isInteger(initialValue) || initialValue < 0 || initialValue > max) throw new RangeError('initialValue is out of range.');
    this.size = size;
    this.counterBits = counterBits;
    this.initialValue = initialValue;
    this.values = new Uint8Array(size);
    this.values.fill(initialValue);
  }

  read(index: number): number { return this.values[this.normalizeIndex(index)] ?? this.initialValue; }
  predictsTaken(index: number): boolean { return this.read(index) >= (1 << (this.counterBits - 1)); }
  update(index: number, taken: boolean): number {
    const normalized = this.normalizeIndex(index);
    const max = (1 << this.counterBits) - 1;
    const current = this.values[normalized] ?? this.initialValue;
    const next = taken ? Math.min(max, current + 1) : Math.max(0, current - 1);
    this.values[normalized] = next;
    return next;
  }
  set(index: number, value: number): void {
    const max = (1 << this.counterBits) - 1;
    if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError('Counter value out of range.');
    this.values[this.normalizeIndex(index)] = value;
  }
  reset(): void { this.values.fill(this.initialValue); }
  /** Copies the current table state for checkpointing or diagnostics. */
  snapshot(): Uint8Array { return this.values.slice(); }
  /** Restores a previously captured table state after validating its width. */
  restore(snapshot: Uint8Array): void {
    if (snapshot.length !== this.size) throw new RangeError('Counter table snapshot size mismatch.');
    const maximum = (1 << this.counterBits) - 1;
    if (snapshot.some((value) => value > maximum)) throw new RangeError('Counter table snapshot contains a value outside the configured counter width.');
    this.values.set(snapshot);
  }
  private normalizeIndex(index: number): number {
    if (!Number.isFinite(index)) throw new TypeError('Table index must be finite.');
    return (Math.trunc(index) >>> 0) & (this.size - 1);
  }
}

export { SaturatingCounter };