/** Instruction lookup by index from the compiled program. */
export const byIndex = (instructions) => new Map((instructions ?? []).map((i) => [i.index, i]))

const I_TYPE_IMM = ['ADDI', 'ANDI', 'ORI', 'LUI', 'LW', 'SW']
const R_TYPE = ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'NOR']

/** ISA facts about an opcode (used to light datapath paths). null when the op is unknown. */
export function opInfo(op) {
  if (!op) return null
  const o = String(op).toUpperCase()
  return {
    usesImm: I_TYPE_IMM.includes(o),
    usesRt: R_TYPE.includes(o) || o === 'BEQ' || o === 'BNE' || o === 'SW',
    isBranch: o === 'BEQ' || o === 'BNE',
    isLoad: o === 'LW',
    isStore: o === 'SW',
    isJump: o === 'J' || o === 'JAL' || o === 'JR',
  }
}
