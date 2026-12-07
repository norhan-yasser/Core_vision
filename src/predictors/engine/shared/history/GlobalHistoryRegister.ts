/**
 * Global History Register.
 *
 * Maintains a bounded history of the most recent predicted or resolved branch directions.
 */
import { maskForBits } from '../../utils/BitUtils.js';

/** Bounded shift register containing the most recent branch directions. */
export class GlobalHistoryRegister {
  readonly bits: number;
  private current = 0n;
  private readonly mask: bigint;

  constructor(bits = 8) {
    if (!Number.isInteger(bits) || bits < 1 || bits > 8192) throw new RangeError('Global history length must be 1..8192 bits.');
    this.bits = bits;
    this.mask = maskForBits(bits);
  }
  get value(): bigint { return this.current; }
  /** Appends one direction bit and discards history beyond the configured width. */
  push(taken: boolean): bigint {
    this.current = ((this.current << 1n) | (taken ? 1n : 0n)) & this.mask;
    return this.current;
  }
  /** Returns the current history value for a prediction checkpoint. */
  snapshot(): bigint { return this.current; }
  /** Restores a checkpoint while applying the configured width mask. */
  restore(snapshot: bigint): void { this.current = snapshot & this.mask; }
  reset(): void { this.current = 0n; }
  toBinaryString(): string { return this.current.toString(2).padStart(this.bits, '0'); }
}