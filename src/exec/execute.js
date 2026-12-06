/**
 * Pure MIPS Instruction Execution Function
 *
 * Shared by both the Reference Simulator and the 5-stage Pipeline Core (EX stage).
 * Must NEVER mutate RegisterFile or Memory directly.
 */

import { alu, signExt16, zeroExt16 } from "./alu.js";

function normalizeOperands(valAOrOperands, valB) {
  if (valAOrOperands !== null && typeof valAOrOperands === "object") {
    const a = valAOrOperands.a ?? valAOrOperands.rs ?? valAOrOperands.valA ?? 0;
    const b = valAOrOperands.b ?? valAOrOperands.rt ?? valAOrOperands.valB ?? 0;
    return { a: a | 0, b: b | 0 };
  }
  return { a: (valAOrOperands ?? 0) | 0, b: (valB ?? 0) | 0 };
}

/**
 * Compute the execution outcome of a single MIPS instruction without side effects.
 *
 * Supports both calling conventions:
 * - Repo contract: executeInstruction(instr, valA, valB)
 * - PDF contract:  executeInstruction(instr, { rs, rt }) or ({ a, b })
 *
 * @param {object} instr Assembled instruction object (supports instr.op or instr.opcode)
 * @param {number|object} [valAOrOperands=0] Value of rs (after forwarding) or operands object
 * @param {number} [valB=0] Value of rt (after forwarding)
 * @returns {{
 *   aluResult: number,
 *   branchTaken: boolean,
 *   branchTarget: number | null,
 *   memAddress: number | null,
 *   writeData: number | null
 * }}
 */
export function executeInstruction(instr, valAOrOperands = 0, valB = 0) {
  if (!instr || typeof instr !== "object") {
    throw new Error("RUNTIME_ERROR: executeInstruction requires an instruction object");
  }

  const op = String(instr.op ?? instr.opcode ?? "").toUpperCase();
  const { a, b } = normalizeOperands(valAOrOperands, valB);
  const imm = instr.imm ?? 0;
  const shamt = instr.shamt ?? 0;

  const result = {
    aluResult: 0,
    branchTaken: false,
    branchTarget: null,
    memAddress: null,
    writeData: null,
  };

  switch (op) {
    // R-type arithmetic & logic
    case "ADD":
    case "ADDU":
    case "SUB":
    case "SUBU":
    case "AND":
    case "OR":
    case "XOR":
    case "NOR":
    case "SLT":
    case "SLTU":
      result.aluResult = alu(op, a, b).result;
      break;

    // R-type shifts (shift rt by shamt)
    case "SLL":
    case "SRL":
    case "SRA":
      result.aluResult = alu(op, a, b, shamt).result;
      break;

    // I-type sign-extended arithmetic/comparison
    case "ADDI":
    case "ADDIU":
      result.aluResult = alu("ADD", a, signExt16(imm)).result;
      break;
    case "SLTI":
      result.aluResult = alu("SLT", a, signExt16(imm)).result;
      break;
    case "SLTIU":
      result.aluResult = alu("SLTU", a, signExt16(imm)).result;
      break;

    // I-type zero-extended logical
    case "ANDI":
      result.aluResult = alu("AND", a, zeroExt16(imm)).result;
      break;
    case "ORI":
      result.aluResult = alu("OR", a, zeroExt16(imm)).result;
      break;
    case "XORI":
      result.aluResult = alu("XOR", a, zeroExt16(imm)).result;
      break;

    // Load upper immediate
    case "LUI":
      result.aluResult = alu("LUI", 0, imm).result;
      break;

    // Memory access (address calculation only — no actual load/store here)
    case "LW":
    case "SW":
      result.memAddress = alu("ADD", a, signExt16(imm)).result;
      result.aluResult = result.memAddress;
      result.writeData = b;
      break;

    // Conditional branches
    case "BEQ":
      result.branchTaken = alu("SUB", a, b).zero;
      result.branchTarget = instr.targetAddress ?? null;
      break;
    case "BNE":
      result.branchTaken = !alu("SUB", a, b).zero;
      result.branchTarget = instr.targetAddress ?? null;
      break;

    // Unconditional jumps
    case "J":
      result.branchTaken = true;
      result.branchTarget = instr.targetAddress ?? null;
      break;
    case "JAL":
      result.aluResult = ((instr.pc ?? 0) + 4) | 0;
      result.branchTaken = true;
      result.branchTarget = instr.targetAddress ?? null;
      break;
    case "JR":
      result.branchTaken = true;
      result.branchTarget = a >>> 0;
      break;

    // No-op
    case "NOP":
      break;

    default:
      throw new Error(`RUNTIME_ERROR: unsupported instruction op "${op}"`);
  }

  return result;
}
