/**
 * Predictor Indexing Functions.
 *
 * Provides PC, GShare, GSelect, skewed, mixed and salted-hash index functions used by prediction tables.
 */
import { hash32, pcWordAddress } from '../../utils/BitUtils.js';

function assertMaskSize(size: number): void {
  if (!Number.isSafeInteger(size) || size < 2 || (size & (size - 1)) !== 0) {
    throw new RangeError('This indexing function requires a power-of-two table size >= 2.');
  }
}

function skewTransform(value: number, bits: number): number {
  const mask = (1 << bits) - 1;
  const mostSignificant = (value >>> (bits - 1)) & 1;
  const leastSignificant = value & 1;
  return ((((mostSignificant ^ leastSignificant) << (bits - 1)) | (value >>> 1)) & mask) >>> 0;
}

function inverseSkewTransform(value: number, bits: number): number {
  const mask = (1 << bits) - 1;
  const mostSignificant = (value >>> (bits - 1)) & 1;
  const nextMostSignificant = (value >>> (bits - 2)) & 1;
  return ((((value << 1) & mask) | (mostSignificant ^ nextMostSignificant)) & mask) >>> 0;
}

/**
 * Common table-index functions used across dynamic, neural and TAGE predictors.
 */
export const Indexing = {
  pc(pc: number, size: number): number {
    if (!Number.isSafeInteger(size) || size < 1) throw new RangeError('Index size must be a positive safe integer.');
    return pcWordAddress(pc) % size;
  },
  /**
   * Smith's address hash: XOR the low m word-address bits with the next m
   * bits, where m = log2(tableSize). The original 16-entry configuration
   * therefore uses a four-bit index from two adjacent PC fields.
   */
  smithXor(pc: number, size: number): number {
    assertMaskSize(size);
    const indexBits = Math.log2(size);
    const mask = size - 1;
    const wordPc = pcWordAddress(pc);
    return ((wordPc & mask) ^ ((wordPc >>> indexBits) & mask)) & mask;
  },
  gshare(pc: number, history: bigint, size: number): number {
    assertMaskSize(size);
    const bits = Math.log2(size);
    const historyPart = Number(history & ((1n << BigInt(bits)) - 1n));
    return (pcWordAddress(pc) ^ historyPart) & (size - 1);
  },
  gselect(pc: number, history: bigint, size: number, pcIndexBits = Math.ceil(Math.log2(size) / 2)): number {
    assertMaskSize(size);
    const indexBits = Math.log2(size);
    if (!Number.isInteger(pcIndexBits) || pcIndexBits < 1 || pcIndexBits >= indexBits) {
      throw new RangeError(`pcIndexBits must be between 1 and ${indexBits - 1}.`);
    }
    const historyIndexBits = indexBits - pcIndexBits;
    const pcMask = (1 << pcIndexBits) - 1;
    const historyMask = (1n << BigInt(historyIndexBits)) - 1n;
    const pcPart = pcWordAddress(pc) & pcMask;
    const historyPart = Number(history & historyMask);
    return ((historyPart << pcIndexBits) | pcPart) & (size - 1);
  },
  mixed(pc: number, history: bigint, path: bigint, size: number, salt = 0): number {
    assertMaskSize(size);
    const mask = BigInt(size - 1);
    const value = BigInt(pcWordAddress(pc)) ^ history ^ (path >> BigInt(salt % 31));
    return Number(value & mask);
  },
  hashed(pc: number, history: bigint, size: number, salt = 0): number {
    assertMaskSize(size);
    const historyLow = Number(history & 0xffff_ffffn);
    return hash32((pcWordAddress(pc) ^ historyLow ^ salt) >>> 0) & (size - 1);
  },
  /**
   * Exact three-bank skewed index functions from Michaud, Seznec and Uhlig
   * (ISCA 1997), equations f0/f1/f2. The input vector concatenates the
   * word-address with the configured-width global history, then is split
   * into V1 (low n bits) and V2 (next n bits), where n=log2(size).
   */
  skewed(pc: number, history: bigint, historyBits: number, size: number, bank: 0 | 1 | 2): number {
    assertMaskSize(size);
    const indexBits = Math.log2(size);
    if (indexBits < 2) throw new RangeError('Skewed predictor table size must be at least 4 entries.');
    if (!Number.isInteger(historyBits) || historyBits < 1 || historyBits > 8192) {
      throw new RangeError('historyBits must be between 1 and 8192.');
    }
    if (bank !== 0 && bank !== 1 && bank !== 2) throw new RangeError('Skewed bank must be 0, 1 or 2.');

    const vector = (BigInt(pcWordAddress(pc)) << BigInt(historyBits)) | (history & ((1n << BigInt(historyBits)) - 1n));
    const mask = size - 1;
    const slice1 = Number(vector & BigInt(mask));
    const slice2 = Number((vector >> BigInt(indexBits)) & BigInt(mask));
    const h1 = skewTransform(slice1, indexBits);
    const h2 = skewTransform(slice2, indexBits);
    const inverse1 = inverseSkewTransform(slice1, indexBits);
    const inverse2 = inverseSkewTransform(slice2, indexBits);

    if (bank === 0) return (h1 ^ inverse2 ^ slice2) & mask;
    if (bank === 1) return (h1 ^ inverse2 ^ slice1) & mask;
    return (inverse1 ^ h2 ^ slice2) & mask;
  },
};