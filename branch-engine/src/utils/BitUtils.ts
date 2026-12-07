/**
 * Bit Manipulation Utilities.
 *
 * Provides bounded bit masks, unsigned address conversion, history folding and deterministic 32-bit hashing.
 */
/** Creates a BigInt mask containing the requested number of low-order one bits. */
export function maskForBits(bits: number): bigint {
  if (!Number.isInteger(bits) || bits < 0 || bits > 8192) throw new RangeError('Bit width must be between 0 and 8192.');
  return bits === 0 ? 0n : (1n << BigInt(bits)) - 1n;
}

/** Validates and normalizes an unsigned 32-bit integer. */
export function unsigned32(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) throw new RangeError('Expected unsigned 32-bit integer.');
  return value >>> 0;
}

/** Converts a byte-addressed PC to its word address. */
export function pcWordAddress(pc: number): number {
  return Math.floor(unsigned32(pc) / 4) >>> 0;
}

/** XOR-folds a bounded history value into the requested output width. */
export function foldHistory(history: bigint, originalLength: number, foldedLength: number): number {
  if (!Number.isInteger(originalLength) || originalLength < 0 || originalLength > 8192) throw new RangeError('Invalid original history length.');
  if (!Number.isInteger(foldedLength) || foldedLength < 1 || foldedLength > 32) throw new RangeError('Folded length must be 1..32.');
  const mask = maskForBits(foldedLength);
  const boundedHistory = history & maskForBits(originalLength);
  let folded = 0n;
  for (let offset = 0; offset < originalLength; offset += foldedLength) {
    folded ^= (boundedHistory >> BigInt(offset)) & mask;
  }
  return Number(folded & mask);
}

/** Applies a deterministic 32-bit integer mixing function. */
export function hash32(value: number, seed = 0x9e3779b9): number {
  let x = Math.imul((value ^ seed) >>> 0, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}
