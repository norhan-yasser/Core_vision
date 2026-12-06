// isa.js — supported instruction metadata (names follow pipeline-contracts.md: `op`, `text`)
// Operand kinds: rd | rs | rt | imm | mem (offset(base)) | label
// operands is the ORDER in which operands are written in the source line

import { AsmError, parseImmediate } from './utils.js';

const R3 = ['rd', 'rs', 'rt'];

export const ISA = {
  // ---- R-type ALU ----
  add:  { op: 'ADD', format: 'R', operands: R3, category: 'alu' },
  sub:  { op: 'SUB', format: 'R', operands: R3, category: 'alu' },
  and:  { op: 'AND', format: 'R', operands: R3, category: 'alu' },
  or:   { op: 'OR',  format: 'R', operands: R3, category: 'alu' },
  xor:  { op: 'XOR', format: 'R', operands: R3, category: 'alu' },
  nor:  { op: 'NOR', format: 'R', operands: R3, category: 'alu' },
  // The simulator has no overflow traps, so ADDU/SUBU behave exactly like ADD/SUB.
  // They are emitted as ADD/SUB (the ops the pipeline & ALU know); `text` still shows "addu ...".
  addu: { op: 'ADD', format: 'R', operands: R3, category: 'alu' },
  subu: { op: 'SUB', format: 'R', operands: R3, category: 'alu' },
  // ---- I-type ALU ----
  addi: { op: 'ADDI', format: 'I', operands: ['rt', 'rs', 'imm'], category: 'alu', immKind: 'signed16' },
  andi: { op: 'ANDI', format: 'I', operands: ['rt', 'rs', 'imm'], category: 'alu', immKind: 'unsigned16' },
  ori:  { op: 'ORI',  format: 'I', operands: ['rt', 'rs', 'imm'], category: 'alu', immKind: 'unsigned16' },
  lui:  { op: 'LUI',  format: 'I', operands: ['rt', 'imm'],       category: 'alu', immKind: 'unsigned16' },
  // ---- memory ----
  lw:   { op: 'LW', format: 'I', operands: ['rt', 'mem'], category: 'load' },
  sw:   { op: 'SW', format: 'I', operands: ['rt', 'mem'], category: 'store' },
  // ---- branches ----
  beq:  { op: 'BEQ', format: 'I', operands: ['rs', 'rt', 'label'], category: 'branch' },
  bne:  { op: 'BNE', format: 'I', operands: ['rs', 'rt', 'label'], category: 'branch' },
  // ---- jumps ----
  j:    { op: 'J',   format: 'J', operands: ['label'], category: 'jump' },
  jal:  { op: 'JAL', format: 'J', operands: ['label'], category: 'jump' },
  jr:   { op: 'JR',  format: 'R', operands: ['rs'],    category: 'jump' },
  // ---- produced only by the `nop` pseudo-instruction ----
  nop:  { op: 'NOP', format: 'R', operands: [], category: 'alu' },
};

const RANGES = {
  signed16:   [-32768, 32767],
  unsigned16: [0, 65535],
};

// Parses a numeric literal and checks it against the instruction's allowed range
export function checkedImmediate(token, kind = 'signed16') {
  const v = parseImmediate(token);
  if (Number.isNaN(v)) throw new AsmError(`Invalid immediate "${token}"`);
  const [lo, hi] = RANGES[kind];
  if (v < lo || v > hi) {
    throw new AsmError(`Immediate ${v} is out of range (${lo} to ${hi})`);
  }
  return v;
}
