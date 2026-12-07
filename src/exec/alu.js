/**
 * MIPS 32-bit ALU & Immediate Extension Helpers
 *
 * Implements all ALU operations required by the CoreVision MIPS ISA
 * using consistent 32-bit signed two's-complement arithmetic.
 */

/**
 * Sign-extend a 16-bit immediate to 32-bit signed integer.
 * Used by ADDI, ADDIU, SLTI, SLTIU, LW, SW.
 */
export function signExt16(imm) {
  return ((imm & 0xffff) << 16) >> 16;
}

/**
 * Zero-extend a 16-bit immediate to 32-bit integer.
 * Used by ANDI, ORI, XORI.
 */
export function zeroExt16(imm) {
  return imm & 0xffff;
}

/**
 * Execute an ALU operation on 32-bit operands.
 *
 * @param {string} op ALU operation name (case-insensitive)
 * @param {number} a First operand (rs value)
 * @param {number} b Second operand (rt value or immediate)
 * @param {number} [shamt=0] Shift amount (0..31) for shift operations
 * @returns {{ result: number, zero: boolean }}
 */
export function alu(op, a, b, shamt = 0) {
  const lhs = a | 0;
  const rhs = b | 0;
  const shift = shamt & 0x1f;
  const key = String(op).toUpperCase();

  let result;
  switch (key) {
    case "ADD":
    case "ADDU":
      result = (lhs + rhs) | 0;
      break;
    case "SUB":
    case "SUBU":
      result = (lhs - rhs) | 0;
      break;
    case "AND":
      result = lhs & rhs;
      break;
    case "OR":
      result = lhs | rhs;
      break;
    case "XOR":
      result = lhs ^ rhs;
      break;
    case "NOR":
      result = ~(lhs | rhs);
      break;
    case "SLL":
      result = (rhs << shift) | 0;
      break;
    case "SRL":
      result = (rhs >>> shift) | 0;
      break;
    case "SRA":
      result = (rhs >> shift) | 0;
      break;
    case "SLT":
      result = lhs < rhs ? 1 : 0;
      break;
    case "SLTU":
      result = (lhs >>> 0) < (rhs >>> 0) ? 1 : 0;
      break;
    case "LUI":
      result = (rhs << 16) | 0;
      break;
    default:
      throw new Error(`RUNTIME_ERROR: unsupported ALU op "${op}"`);
  }

  return { result, zero: result === 0 };
}
