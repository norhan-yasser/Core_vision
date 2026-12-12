/**
 * MIPS Golden Reference Simulator (Sequential Execution Engine)
 *
 * Executes an assembled MIPS Program sequentially (without pipelining) using
 * RegisterFile, Memory, and executeInstruction. Serves as the golden reference
 * to verify pipeline correctness and generate the branch trace for predictors.
 *
 * Exported as both `execute` (CoreVision repo/backend contract) and
 * `runReference` (execution module specification).
 */

import { RegisterFile, REG_NAMES } from "./registerFile.js";
import { Memory } from "./memory.js";
import { executeInstruction } from "./execute.js";

const WRITES_RD = new Set([
  "ADD", "ADDU", "SUB", "SUBU", "AND", "OR", "XOR", "NOR",
  "SLL", "SRL", "SRA", "SLT", "SLTU",
]);

const WRITES_RT = new Set([
  "ADDI", "ADDIU", "ANDI", "ORI", "XORI", "SLTI", "SLTIU", "LUI", "LW",
]);

const BRANCH_OPS = new Set(["BEQ", "BNE"]);
const JUMP_OPS = new Set(["J", "JAL", "JR"]);

function normalizeOptions(maxStepsOrOptions) {
  if (typeof maxStepsOrOptions === "number") {
    return { maxSteps: maxStepsOrOptions };
  }
  const opts = maxStepsOrOptions && typeof maxStepsOrOptions === "object" ? maxStepsOrOptions : {};
  return {
    maxSteps: opts.maxSteps ?? opts.maxInstructions ?? 10000,
    initialRegisters: opts.initialRegisters,
    initialMemory: opts.initialMemory,
    marsDefaults: opts.marsDefaults ?? false,
  };
}

function resolveNextIndex(targetAddress, basePc, totalInstructions) {
  if (typeof targetAddress !== "number" || !Number.isInteger(targetAddress)) {
    throw new Error(`RUNTIME_ERROR: invalid branch/jump target address ${targetAddress}`);
  }
  const offset = targetAddress - basePc;
  if (offset % 4 !== 0) {
    throw new Error(`RUNTIME_ERROR: unaligned branch/jump target 0x${(targetAddress >>> 0).toString(16)}`);
  }
  const nextIdx = offset / 4;
  if (nextIdx < 0 || nextIdx > totalInstructions) {
    throw new Error(`RUNTIME_ERROR: branch/jump target 0x${(targetAddress >>> 0).toString(16)} out of program bounds`);
  }
  return nextIdx;
}

/**
 * Execute an assembled program sequentially and return execution steps,
 * branch trace, and final architectural state.
 *
 * @param {{ instructions: object[], data?: Array<{address:number, value:number}> }} program
 * @param {number | { maxSteps?: number, maxInstructions?: number, initialRegisters?: object, initialMemory?: any, marsDefaults?: boolean }} [maxStepsOrOptions=10000]
 */
export function execute(program, maxStepsOrOptions = 10000) {
  if (!program || !Array.isArray(program.instructions)) {
    throw new Error("RUNTIME_ERROR: execute() requires a program with an instructions array");
  }

  const opts = normalizeOptions(maxStepsOrOptions);
  const instrs = program.instructions;
  const regs = new RegisterFile({
    initialRegisters: opts.initialRegisters,
    marsDefaults: opts.marsDefaults,
  });
  const memory = new Memory(program.data ?? []);
  if (opts.initialMemory) {
    memory.loadInitialData(opts.initialMemory);
  }

  const steps = [];
  const trace = [];
  const basePc = instrs.length > 0 ? instrs[0].pc : 0x00400000;
  let i = 0;

  while (i < instrs.length) {
    if (steps.length >= opts.maxSteps) {
      throw new Error(`STEP_LIMIT: stopped after ${opts.maxSteps} instructions`);
    }

    regs.clearChanges();
    memory.clearLastAccess();

    const ins = instrs[i];
    const op = String(ins.op ?? ins.opcode ?? "").toUpperCase();
    const text = ins.text ?? ins.source ?? op;
    const a = regs.read(ins.rs ?? 0);
    const b = regs.read(ins.rt ?? 0);

    const exec = executeInstruction(ins, a, b);

    let next = i + 1;
    let dest = null;
    let value = null;
    let branch = null;

    if (WRITES_RD.has(op)) {
      dest = ins.rd;
      value = exec.aluResult;
    } else if (op === "LW") {
      dest = ins.rt;
      value = memory.loadWord(exec.memAddress);
    } else if (WRITES_RT.has(op)) {
      dest = ins.rt;
      value = exec.aluResult;
    } else if (op === "JAL") {
      dest = 31; // $ra
      value = exec.aluResult;
    }

    if (op === "SW") {
      memory.storeWord(exec.memAddress, exec.writeData);
    }

    if (dest !== null && dest !== undefined) {
      regs.write(dest, value);
    }

    if (BRANCH_OPS.has(op)) {
      branch = { n: trace.length + 1, taken: exec.branchTaken, a, b };
      trace.push({
        n: branch.n,
        pc: ins.pc,
        text,
        target: exec.branchTarget,
        taken: exec.branchTaken,
      });
      if (exec.branchTaken) {
        next = resolveNextIndex(exec.branchTarget, basePc, instrs.length);
      }
    } else if (JUMP_OPS.has(op)) {
      next = resolveNextIndex(exec.branchTarget, basePc, instrs.length);
    }

    const wroteNonZero = dest !== null && dest !== undefined && dest !== 0;

    steps.push({
      i: steps.length,
      index: ins.index ?? i,
      pc: ins.pc,
      text,
      changedRegister: wroteNonZero ? REG_NAMES[dest] : null,
      value: wroteNonZero ? (value | 0) : null,
      branch,
      memoryAccess: memory.lastAccess,
      registers: regs.snapshot(),
    });

    i = next;
  }

  return {
    instructionsExecuted: steps.length,
    steps,
    trace,
    branchOutcomes: trace,
    finalRegisters: regs.snapshot(),
    finalMemory: memory.snapshot(),
    error: null,
  };
}

/**
 * Alias matching the execution module specification (`runReference(program, options)`).
 */
export function runReference(program, options = {}) {
  return execute(program, options);
}
