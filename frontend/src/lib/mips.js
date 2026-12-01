// MIPS ISA conventions (not simulation results): register numbering and pipeline stage names.

export const REG_NAMES = [
  '$zero', '$at', '$v0', '$v1', '$a0', '$a1', '$a2', '$a3',
  '$t0', '$t1', '$t2', '$t3', '$t4', '$t5', '$t6', '$t7',
  '$s0', '$s1', '$s2', '$s3', '$s4', '$s5', '$s6', '$s7',
  '$t8', '$t9', '$k0', '$k1', '$gp', '$sp', '$fp', '$ra',
]

/** Register number (0–31, as used in compiled instructions) → name ("$t0"). */
export const regName = (n) => (n === null || n === undefined ? null : REG_NAMES[n] ?? `$${n}`)

export const STAGES = ['IF', 'ID', 'EX', 'MEM', 'WB']

export const STAGE_INFO = {
  IF: 'Instruction fetch — read the instruction at PC; branches are predicted here.',
  ID: 'Instruction decode — read registers; load-use hazards stall here.',
  EX: 'Execute — ALU work; forwarding muxes; branches resolve here.',
  MEM: 'Memory — lw reads / sw writes data memory.',
  WB: 'Write back — result written to the register file; the instruction retires.',
}

export const BRANCH_OPS = ['BEQ', 'BNE']
export const isBranchOp = (op) => BRANCH_OPS.includes(String(op).toUpperCase())
