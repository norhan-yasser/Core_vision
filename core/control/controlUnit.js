// controlUnit.js — getControlSignals(instruction) + descriptions for the Control Signals page
// Takes an instruction from assemble() (uses `instr.op`). null / bubble -> all zeros

import { ISA } from '../assembler/isa.js';

const base = (over = {}) => ({
  RegDst: 0, RegWrite: 0, ALUSrc: 0, ALUOp: '00',
  MemRead: 0, MemWrite: 0, MemToReg: 0, Branch: 0, Jump: 0,
  ...over,
});

export function getControlSignals(instr) {
  if (!instr || !instr.op || instr.op === 'NOP') return base(); // bubble / nop: nothing active
  const spec = ISA[String(instr.op).toLowerCase()];
  if (!spec) throw new Error(`No control signals for op "${instr.op}"`);

  switch (spec.category) {
    case 'alu':
      return spec.format === 'R'
        ? base({ RegDst: 1, RegWrite: 1, ALUOp: '10' })              // R-type
        : base({ RegWrite: 1, ALUSrc: 1, ALUOp: '11' });             // addi/andi/ori/lui
    case 'load':  return base({ RegWrite: 1, ALUSrc: 1, MemRead: 1, MemToReg: 1 });
    case 'store': return base({ ALUSrc: 1, MemWrite: 1 });
    case 'branch': return base({ Branch: 1, ALUOp: '01' });          // beq / bne
    case 'jump':
      // jal also writes $ra (PC+4) and jr takes its target from a register:
      // the pipeline decides that from the op
      return instr.op === 'JAL' ? base({ Jump: 1, RegWrite: 1 }) : base({ Jump: 1 });
    default:
      throw new Error(`Unhandled category "${spec.category}"`);
  }
}

export const SIGNAL_DESCRIPTIONS = {
  RegDst:   'Destination register: 1 = rd (R-type), 0 = rt (I-type / lw).',
  RegWrite: 'Write the result into the register file in WB.',
  ALUSrc:   'Second ALU input: 1 = sign/zero-extended immediate, 0 = register rt.',
  ALUOp:    'ALU control hint: 00 = add (lw/sw), 01 = subtract/compare (branches), 10 = decode funct (R-type), 11 = I-type arithmetic/logic.',
  MemRead:  'Read from data memory (lw).',
  MemWrite: 'Write to data memory (sw).',
  MemToReg: 'Value written back: 1 = data memory output, 0 = ALU result.',
  Branch:   'Instruction is a conditional branch (beq / bne).',
  Jump:     'Instruction is an unconditional jump (j / jal / jr).',
};
