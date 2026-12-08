/** Conditional branch opcodes supported by the project's simple MIPS32 teaching subset. */
export const MIPS32_BASE_CONDITIONAL_BRANCH_OPCODES = [
  'BEQ', 'BNE', 'BGTZ', 'BLEZ', 'BLTZ', 'BGEZ',
] as const;

export type Mips32BaseConditionalBranchOpcode = (typeof MIPS32_BASE_CONDITIONAL_BRANCH_OPCODES)[number];

/** Supported MIPS conditional branch mnemonics, while allowing extension opcodes. */
export type MipsBranchOpcode = Mips32BaseConditionalBranchOpcode | (string & {});

/** Fixed size of every instruction in the supported MIPS32 base instruction subset. */
export const MIPS32_INSTRUCTION_SIZE_BYTES = 4;

/** Computes the sequential PC using unsigned 32-bit MIPS address arithmetic. */
export function getMips32FallThroughAddress(pc: number): number {
  if (!Number.isSafeInteger(pc) || pc < 0 || pc > 0xffff_ffff) {
    throw new RangeError('pc must be an unsigned 32-bit integer address.');
  }
  return (pc + MIPS32_INSTRUCTION_SIZE_BYTES) >>> 0;
}

/**
 * Optional supplementary facts attached by a compiler, CFG analyzer or profiler.
 * Every field is optional; the prediction API never requires a metadata object.
 * Address-derived facts such as forward/backward direction are computed by the
 * engine and should not be duplicated here.
 */
export interface BranchStaticMetadata {
  /** Branch probability produced by compiler/control-flow analysis. */
  readonly cfgTakenProbability?: number;
  /** Observed Taken frequency imported from an external execution profile. */
  readonly profileTakenProbability?: number;
  /** Explicit direction hint emitted by the compiler or frontend. */
  readonly compilerHint?: 'taken' | 'not-taken';
  /** Optional loop analysis; address direction alone does not prove a CFG back edge. */
  readonly loop?: {
    readonly isLoopBackEdge?: boolean;
    readonly likelyTaken?: boolean;
    readonly expectedIterations?: number;
  };
  /** Optional control-flow classification emitted by the frontend. */
  readonly branchClass?: 'loop' | 'if' | 'call' | 'unknown';
  /** Optional call-chain/program context key used by context-aware predictors such as LLBP-inspired. */
  readonly programContextId?: string | number;
}

/**
 * Branch instance information supplied by the pipeline simulator.
 * `dynamicId` distinguishes executions of the same static branch instruction.
 */
export interface BranchInfo {
  /** Unique ID for this dynamic execution of a branch instruction. */
  readonly dynamicId: string;
  /** Unsigned 32-bit address of the branch instruction. */
  readonly pc: number;
  /** Decoded branch opcode, for example BEQ or BNE. */
  readonly opcode: MipsBranchOpcode;
  /** Address selected when the branch is taken. */
  readonly targetAddress: number;
  /**
   * Optional cached sequential address. When omitted, the engine derives it
   * from `pc` using the fixed 4-byte MIPS32 instruction size.
   */
  readonly fallThroughAddress?: number;
  /**
   * Optional decoded source-register indices in encoded operand order (0..31; $zero is 0).
   * This is register identity only, never a run-time register value. Some research predictors
   * may use it as an operand feature; simple opcode-bias predictors deliberately ignore it.
   */
  readonly sourceRegisterIndices?: readonly number[];
  /** Optional compiler/CFG/profile enrichment; safe to omit entirely. */
  readonly staticMetadata?: BranchStaticMetadata;
}