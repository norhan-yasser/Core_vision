/**
 * Input Validation Utilities.
 *
 * Validates branch inputs, address ranges, power-of-two sizes and numeric predictor configuration values.
 */
import { getMips32FallThroughAddress, type BranchInfo } from '../core/types/BranchInfo.js';

/** Validates a power-of-two table size. */
export function assertPowerOfTwo(value: number, name: string, minimum = 2): void {
  if (!Number.isSafeInteger(value) || value < minimum || (value & (value - 1)) !== 0) {
    throw new RangeError(`${name} must be a power of two >= ${minimum}.`);
  }
}

/** Validates an unsigned 32-bit MIPS address. */
export function validateAddress(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
    throw new RangeError(`${field} must be an unsigned 32-bit integer address.`);
  }
}

/** Validates the public branch input, including optional static metadata. */
export function validateBranchInfo(branch: BranchInfo): void {
  if (!branch || typeof branch !== 'object') throw new TypeError('BranchInfo must be an object.');
  if (typeof branch.dynamicId !== 'string' || branch.dynamicId.trim().length === 0) {
    throw new TypeError('BranchInfo.dynamicId must be a non-empty string.');
  }
  validateAddress(branch.pc, 'BranchInfo.pc');
  validateAddress(branch.targetAddress, 'BranchInfo.targetAddress');
  if (branch.fallThroughAddress !== undefined) {
    validateAddress(branch.fallThroughAddress, 'BranchInfo.fallThroughAddress');
    if (branch.fallThroughAddress !== getMips32FallThroughAddress(branch.pc)) {
      throw new RangeError('BranchInfo.fallThroughAddress must equal the MIPS32 sequential address (pc + 4).');
    }
  }
  if (typeof branch.opcode !== 'string' || branch.opcode.length === 0) {
    throw new TypeError('BranchInfo.opcode must be a non-empty string.');
  }
  if (branch.sourceRegisterIndices !== undefined) {
    if (!Array.isArray(branch.sourceRegisterIndices)) {
      throw new TypeError('BranchInfo.sourceRegisterIndices must be an array when supplied.');
    }
    const opcode = branch.opcode.trim().toUpperCase();
    const expectedLength = opcode === 'BEQ' || opcode === 'BNE' ? 2 : 1;
    if (branch.sourceRegisterIndices.length !== expectedLength) {
      throw new RangeError(`BranchInfo.sourceRegisterIndices for ${opcode} must contain ${expectedLength} register index(es).`);
    }
    for (const index of branch.sourceRegisterIndices) {
      if (!Number.isInteger(index) || index < 0 || index > 31) {
        throw new RangeError('BranchInfo.sourceRegisterIndices entries must be integer MIPS register indices from 0 to 31.');
      }
    }
  }
  const metadata = branch.staticMetadata;
  if (metadata !== undefined && (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata))) {
    throw new TypeError('BranchInfo.staticMetadata must be an object when supplied.');
  }
  if (metadata?.loop !== undefined && (metadata.loop === null || typeof metadata.loop !== 'object' || Array.isArray(metadata.loop))) {
    throw new TypeError('staticMetadata.loop must be an object when supplied.');
  }
  for (const [key, value] of [
    ['cfgTakenProbability', metadata?.cfgTakenProbability],
    ['profileTakenProbability', metadata?.profileTakenProbability],
  ] as const) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) {
      throw new RangeError(`staticMetadata.${key} must be between 0 and 1.`);
    }
  }
  const compilerHint = metadata?.compilerHint;
  if (compilerHint !== undefined && compilerHint !== 'taken' && compilerHint !== 'not-taken') {
    throw new TypeError('staticMetadata.compilerHint must be \"taken\" or \"not-taken\".');
  }
  const branchClass = metadata?.branchClass;
  if (branchClass !== undefined && !['loop', 'if', 'call', 'unknown'].includes(branchClass)) {
    throw new TypeError('staticMetadata.branchClass must be loop, if, call or unknown.');
  }
  const loop = metadata?.loop;
  if (loop?.isLoopBackEdge !== undefined && typeof loop.isLoopBackEdge !== 'boolean') {
    throw new TypeError('staticMetadata.loop.isLoopBackEdge must be a boolean.');
  }
  if (loop?.likelyTaken !== undefined && typeof loop.likelyTaken !== 'boolean') {
    throw new TypeError('staticMetadata.loop.likelyTaken must be a boolean.');
  }
  const contextId = metadata?.programContextId;
  if (contextId !== undefined && !(typeof contextId === 'string' && contextId.trim().length > 0) && !(typeof contextId === 'number' && Number.isSafeInteger(contextId))) {
    throw new TypeError('staticMetadata.programContextId must be a non-empty string or a safe integer.');
  }
  const iterations = loop?.expectedIterations;
  if (iterations !== undefined && (!Number.isInteger(iterations) || iterations < 1)) {
    throw new RangeError('staticMetadata.loop.expectedIterations must be a positive integer.');
  }
}

/** Reads and validates an integer option with a documented fallback and range. */
export function validateConfigNumber(config: Readonly<Record<string, unknown>>, key: string, fallback: number, min: number, max: number): number {
  const value = config[key] ?? fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${key} must be an integer between ${min} and ${max}.`);
  }
  return value;
}
