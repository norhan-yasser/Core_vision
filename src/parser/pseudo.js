// pseudo.js — li, la, move, nop  ->  real instructions
// Each expansion returns "partial" instructions (only the fields that matter)
// assembler.js fills in the rest (pc, line, text, fromPseudo...)

import { AsmError, parseImmediate, resolveLabel } from './utils.js';
import { parseRegister } from './registers.js';

const OPERAND_COUNT = { li: 2, la: 2, move: 2, nop: 0 };
const AT = 1; // $at, the assembler temporary

export const isPseudo = (mnemonic) => Object.prototype.hasOwnProperty.call(OPERAND_COUNT, mnemonic);

function expectOperands(mnemonic, ops) {
  if (ops.length !== OPERAND_COUNT[mnemonic]) {
    throw new AsmError(`"${mnemonic}" expects ${OPERAND_COUNT[mnemonic]} operand(s) but got ${ops.length}`);
  }
}

function parseLiValue(token) {
  const v = parseImmediate(token);
  if (Number.isNaN(v)) throw new AsmError(`Invalid immediate "${token}"`);
  if (v < -0x80000000 || v > 0xFFFFFFFF) throw new AsmError(`Immediate ${v} does not fit in 32 bits`);
  return v;
}

// li: pick the shortest real sequence. The SAME plan is used for sizing (pass 1) and emitting (pass 2)
function planLi(rt, v) {
  if (v >= -32768 && v <= 32767) return [{ op: 'ADDI', rs: 0, rt, imm: v }];
  if (v >= 0 && v <= 0xFFFF)     return [{ op: 'ORI',  rs: 0, rt, imm: v }];
  const u = v >>> 0;
  const hi = (u >>> 16) & 0xFFFF;
  const lo = u & 0xFFFF;
  const out = [{ op: 'LUI', rt, imm: hi }];
  if (lo !== 0) out.push({ op: 'ORI', rs: rt, rt, imm: lo });
  return out;
}

// Number of real instructions this pseudo will become (used in pass 1, labels may not exist yet)
export function pseudoSize(mnemonic, ops) {
  expectOperands(mnemonic, ops);
  switch (mnemonic) {
    case 'li': return planLi(parseRegister(ops[0]), parseLiValue(ops[1])).length;
    case 'la': parseRegister(ops[0]); return 2;
    case 'move': parseRegister(ops[0]); parseRegister(ops[1]); return 1;
    case 'nop': return 1;
    default: throw new AsmError(`Unknown pseudo instruction "${mnemonic}"`);
  }
}

// Real expansion (used in pass 2, symbols are complete)
export function expandPseudo(mnemonic, ops, symbols) {
  expectOperands(mnemonic, ops);
  switch (mnemonic) {
    case 'li':
      return planLi(parseRegister(ops[0]), parseLiValue(ops[1]));
    case 'la': {
      const rt = parseRegister(ops[0]);
      const addr = resolveLabel(ops[1], symbols) >>> 0;
      return [
        { op: 'LUI', rt: AT, imm: (addr >>> 16) & 0xFFFF },
        { op: 'ORI', rs: AT, rt, imm: addr & 0xFFFF },
      ];
    }
    case 'move': // move rd, rs  ->  add rd, rs, $zero
      return [{ op: 'ADD', rd: parseRegister(ops[0]), rs: parseRegister(ops[1]), rt: 0 }];
    case 'nop':  // the contract has a real NOP op
      return [{ op: 'NOP' }];
    default:
      throw new AsmError(`Unknown pseudo instruction "${mnemonic}"`);
  }
}
