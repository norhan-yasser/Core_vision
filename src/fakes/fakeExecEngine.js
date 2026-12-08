import { RegisterFile, Memory, REG_NAMES, executeInstruction } from "../pipeline/_stubs.js";

const WRITES_RD = new Set(["ADD", "ADDU", "SUB", "SUBU", "AND", "OR", "XOR", "NOR"]);
const WRITES_RT = new Set(["ADDI", "ANDI", "ORI", "LUI", "LW"]);

export function execute(program, maxSteps = 10000) {
  const instrs = program.instructions;
  const regs = new RegisterFile();
  const memory = new Memory(program.data ?? []);
  const steps = [];
  const trace = [];
  let i = 0;

  while (i < instrs.length) {
    if (steps.length >= maxSteps) throw new Error(`STEP_LIMIT: stopped after ${maxSteps} instructions`);
    const ins = instrs[i];
    const a = regs.read(ins.rs ?? 0);
    const b = regs.read(ins.rt ?? 0);
    const r = executeInstruction(ins, a, b);
    let next = i + 1;
    let dest = null;
    let value = null;
    let branch = null;

    if (WRITES_RD.has(ins.op)) { dest = ins.rd; value = r.aluResult; }
    else if (ins.op === "LW") { dest = ins.rt; value = memory.loadWord(r.memAddress); }
    else if (WRITES_RT.has(ins.op)) { dest = ins.rt; value = r.aluResult; }
    else if (ins.op === "JAL") { dest = 31; value = r.aluResult; }
    if (ins.op === "SW") memory.storeWord(r.memAddress, r.writeData);
    if (dest !== null) regs.write(dest, value);

    if (ins.op === "BEQ" || ins.op === "BNE") {
      branch = { n: trace.length + 1, taken: r.branchTaken, a, b };
      trace.push({ n: branch.n, pc: ins.pc, text: ins.text, target: ins.targetAddress, taken: r.branchTaken });
      if (r.branchTaken) next = (ins.targetAddress - instrs[0].pc) / 4;
    } else if (ins.op === "J" || ins.op === "JAL" || ins.op === "JR") {
      next = (r.branchTarget - instrs[0].pc) / 4;
    }

    steps.push({
      i: steps.length, index: ins.index, pc: ins.pc, text: ins.text,
      changedRegister: dest !== null && dest !== 0 ? REG_NAMES[dest] : null,
      value: dest !== null && dest !== 0 ? value : null,
      branch,
      registers: regs.snapshot(),
    });
    i = next;
  }

  return {
    instructionsExecuted: steps.length,
    steps,
    trace,
    finalRegisters: regs.snapshot(),
    finalMemory: memory.snapshot(),
  };
}
