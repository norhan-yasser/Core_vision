/**
 * Visual tone for a "Why?" event sentence. Only tints the sentence the engine wrote — never changes it.
 * Returns one of: wrong | stall | fwd | correct | read | write | neutral
 */
export function eventTone(text = '') {
  const t = String(text).toLowerCase()
  if (t.includes('mispredict') || t.includes('flush') || t.includes('redirect')) return 'wrong'
  if (t.includes('stall') || t.includes('hazard')) return 'stall'
  if (t.includes('forward')) return 'fwd'
  if (/\bcorrect\b/.test(t)) return 'correct'
  if (/\breads?\b/.test(t) && t.includes('mem')) return 'read'
  if (/\bwrites?\b/.test(t) && t.includes('mem')) return 'write'
  return 'neutral'
}

export const EVENT_TONE_CLASS = {
  wrong: 'border-wrong',
  stall: 'border-stall',
  fwd: 'border-fwd',
  correct: 'border-correct',
  read: 'border-nottaken',
  write: 'border-taken',
  neutral: 'border-moss',
}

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
