/**
 * Saturating Counter.
 *
 * Implements a bounded unsigned counter whose value moves one step toward the latest branch outcome.
 */
/**
 * Fixed-width saturating counter used to encode a branch-direction preference.
 * The most significant bit determines the predicted direction.
 */
export class SaturatingCounter {
  readonly bits: number;
  readonly minimum: number;
  readonly maximum: number;
  private current: number;

  constructor(bits = 2, initialValue?: number) {
    if (!Number.isInteger(bits) || bits < 1 || bits > 8) throw new RangeError('Counter bits must be between 1 and 8.');
    this.bits = bits;
    this.minimum = 0;
    this.maximum = (1 << bits) - 1;
    const initial = initialValue ?? (1 << (bits - 1));
    if (!Number.isInteger(initial) || initial < this.minimum || initial > this.maximum) throw new RangeError('Initial counter state is out of range.');
    this.current = initial;
  }

  get value(): number { return this.current; }
  get predictsTaken(): boolean { return this.current >= (1 << (this.bits - 1)); }
  /** Moves the counter one state toward strongly taken. */
  increment(): number { this.current = Math.min(this.maximum, this.current + 1); return this.current; }
  /** Moves the counter one state toward strongly not taken. */
  decrement(): number { this.current = Math.max(this.minimum, this.current - 1); return this.current; }
  /** Updates the state using the actual branch direction. */
  update(taken: boolean): number { return taken ? this.increment() : this.decrement(); }
  reset(value = (1 << (this.bits - 1))): void {
    if (!Number.isInteger(value) || value < this.minimum || value > this.maximum) throw new RangeError('Counter reset state is out of range.');
    this.current = value;
  }
}