// assembler.js — assemble(source) -> { instructions, data, symbols, errors }
// THE function the backend imports. Output follows pipeline-contracts.md section 1.
//
// Two passes:
//   Pass 1: walk the lines, track the current section + address, build the symbol table,
//           and remember every instruction statement (with its size in real instructions).
//   Pass 2: encode every statement (expanding pseudo ones), resolve labels -> addresses.
// User mistakes are collected per line in `errors` (never thrown). If there is any error,
// the result has no instructions, so the backend can answer COMPILE_ERROR directly.

import { AsmError, TEXT_BASE, DATA_BASE, parseImmediate, resolveLabel } from './utils.js';
import { parseRegister, registerName } from './registers.js';
import { ISA, checkedImmediate } from './isa.js';
import { isPseudo, pseudoSize, expandPseudo } from './pseudo.js';

export { TEXT_BASE, DATA_BASE };

const hex16 = (v) => `0x${(v & 0xFFFF).toString(16).padStart(4, '0')}`;

// Real instruction -> display text, e.g. "addi $t2, $zero, 0", "lw $t0, 0($s0)", "bne $t0, $t1, INNER".
// Lowercase op, register names, ", " between parts; lui/ori/andi immediates in hex; branches/jumps show the label.
export function formatInstruction(ins) {
  const op = String(ins.op).toLowerCase();
  const r = registerName;
  const label = ins.target ?? (ins.targetAddress == null ? '' : `0x${ins.targetAddress.toString(16).padStart(8, '0')}`);
  switch (ins.op) {
    case 'ADD': case 'SUB': case 'AND': case 'OR': case 'XOR': case 'NOR':
      return `${op} ${r(ins.rd)}, ${r(ins.rs)}, ${r(ins.rt)}`;
    case 'ADDI':
      return `${op} ${r(ins.rt)}, ${r(ins.rs)}, ${ins.imm}`;
    case 'ANDI': case 'ORI':
      return `${op} ${r(ins.rt)}, ${r(ins.rs)}, ${hex16(ins.imm)}`;
    case 'LUI':
      return `${op} ${r(ins.rt)}, ${hex16(ins.imm)}`;
    case 'LW': case 'SW':
      return `${op} ${r(ins.rt)}, ${ins.imm}(${r(ins.rs)})`;
    case 'BEQ': case 'BNE':
      return `${op} ${r(ins.rs)}, ${r(ins.rt)}, ${label}`;
    case 'J': case 'JAL':
      return `${op} ${label}`;
    case 'JR':
      return `${op} ${r(ins.rs)}`;
    case 'NOP':
      return 'nop';
    default:
      throw new Error(`Internal error: no text format for op ${ins.op}`);
  }
}

const LABEL_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/;
const MEM_RE = /^([-+]?(?:0x[0-9a-f]+|\d+))?\s*\(\s*(\$\w+)\s*\)$/i;

// Instruction fields, with "unused" defaults (null = not used by this instruction)
const emptyFields = () => ({
  op: null, format: null,
  rs: null, rt: null, rd: null,
  imm: null,
  target: null, targetAddress: null,
});

// Encodes one REAL (non-pseudo) instruction into partial fields
function encodeInstruction(mnemonic, operands, symbols) {
  const spec = ISA[mnemonic];
  if (operands.length !== spec.operands.length) {
    throw new AsmError(
      `"${mnemonic}" expects ${spec.operands.length} operand(s) (${spec.operands.join(', ')}) but got ${operands.length}`,
    );
  }
  const f = { ...emptyFields(), op: spec.op, format: spec.format };

  spec.operands.forEach((kind, i) => {
    const tok = operands[i];
    if (!tok) throw new AsmError(`Operand ${i + 1} of "${mnemonic}" is empty`);
    switch (kind) {
      case 'rd': case 'rs': case 'rt':
        f[kind] = parseRegister(tok);
        break;
      case 'imm':
        f.imm = checkedImmediate(tok, spec.immKind);
        break;
      case 'mem': { // offset($base)
        const m = tok.match(MEM_RE);
        if (!m) throw new AsmError(`Invalid memory operand "${tok}" (expected offset($reg))`);
        f.imm = m[1] ? checkedImmediate(m[1], 'signed16') : 0;
        f.rs = parseRegister(m[2]);
        break;
      }
      case 'label': {
        const addr = resolveLabel(tok, symbols);
        if (addr >= DATA_BASE) throw new AsmError(`Label "${tok}" is in .data and cannot be a jump/branch target`);
        f.target = tok;
        f.targetAddress = addr;
        break;
      }
      default:
        throw new Error(`Internal error: unknown operand kind ${kind}`);
    }
  });
  return f;
}

export function assemble(source) {
  const errors = [];
  const symbols = {};
  const data = [];
  const statements = []; // pass-1 output
  const lines = String(source ?? '').split(/\r?\n/);

  let section = 'text';
  let textAddr = TEXT_BASE;
  let dataAddr = DATA_BASE;
  let pendingDataLabel = null; // label waiting for the next .word/.space

  const fail = (line, err) => {
    if (err instanceof AsmError) errors.push({ line, message: err.message });
    else throw err; // a real bug in the assembler: don't hide it as a user error
  };

  const defineLabel = (name, line) => {
    if (Object.prototype.hasOwnProperty.call(symbols, name)) {
      errors.push({ line, message: `Duplicate label "${name}"` });
      return;
    }
    symbols[name] = section === 'text' ? textAddr : dataAddr;
    if (section === 'data') pendingDataLabel = name;
  };

  // ------------------------------ PASS 1 ------------------------------
  lines.forEach((raw, i) => {
    const line = i + 1; // original line number is preserved for errors
    try {
      let rest = raw.split('#')[0].trim(); // remove comment
      if (!rest) return;

      // one or more labels at the start of the line
      let m;
      while ((m = rest.match(LABEL_RE))) {
        defineLabel(m[1], line);
        rest = m[2].trim();
      }
      if (!rest) return;

      // ---- directives ----
      if (rest.startsWith('.')) {
        const [dir, ...argParts] = rest.split(/\s+/);
        const argText = argParts.join(' ').trim();
        switch (dir.toLowerCase()) {
          case '.data': section = 'data'; pendingDataLabel = null; return;
          case '.text': section = 'text'; pendingDataLabel = null; return;
          case '.globl': case '.global': return;
          case '.word': {
            if (section !== 'data') throw new AsmError('.word is only allowed in the .data section');
            if (!argText) throw new AsmError('.word needs at least one value');
            argText.split(',').forEach((tok, idx) => {
              const v = parseImmediate(tok.trim());
              if (Number.isNaN(v)) throw new AsmError(`Invalid .word value "${tok.trim()}"`);
              if (v < -0x80000000 || v > 0xFFFFFFFF) throw new AsmError(`.word value ${v} does not fit in 32 bits`);
              data.push({ address: dataAddr, value: v | 0, label: idx === 0 ? pendingDataLabel : null });
              if (idx === 0) pendingDataLabel = null;
              dataAddr += 4;
            });
            return;
          }
          case '.space': {
            if (section !== 'data') throw new AsmError('.space is only allowed in the .data section');
            const n = parseImmediate(argText);
            if (Number.isNaN(n) || n <= 0 || n > 4096) throw new AsmError('.space needs a size between 1 and 4096 bytes');
            for (let w = 0; w < Math.ceil(n / 4); w++) {
              data.push({ address: dataAddr, value: 0, label: w === 0 ? pendingDataLabel : null });
              if (w === 0) pendingDataLabel = null;
              dataAddr += 4;
            }
            return;
          }
          default:
            throw new AsmError(`Unknown directive "${dir}"`);
        }
      }

      // ---- instructions ----
      if (section !== 'text') throw new AsmError('Instructions must be in the .text section');
      const sp = rest.search(/\s/);
      const mnemonic = (sp === -1 ? rest : rest.slice(0, sp)).toLowerCase();
      const opText = sp === -1 ? '' : rest.slice(sp).trim();
      const operands = opText === '' ? [] : opText.split(',').map((s) => s.trim());

      let size;
      if (isPseudo(mnemonic)) size = pseudoSize(mnemonic, operands);
      else if (ISA[mnemonic]) size = 1;
      else throw new AsmError(`Unknown instruction "${mnemonic}"`);

      statements.push({ line, text: rest, mnemonic, operands, pc: textAddr, pseudo: isPseudo(mnemonic) });
      textAddr += 4 * size;
    } catch (err) {
      fail(line, err);
    }
  });

  // ------------------------------ PASS 2 ------------------------------
  const instructions = [];
  for (const st of statements) {
    try {
      const parts = st.pseudo
        ? expandPseudo(st.mnemonic, st.operands, symbols).map((p) => ({
            ...emptyFields(), format: ISA[p.op.toLowerCase()].format, ...p,
          }))
        : [encodeInstruction(st.mnemonic, st.operands, symbols)];

      const source = st.text.replace(/\s+/g, ' '); // the line as written, spaces collapsed
      parts.forEach((p, k) => {
        const pc = st.pc + 4 * k;
        instructions.push({
          index: (pc - TEXT_BASE) / 4, pc, line: st.line, source, text: formatInstruction(p),
          op: p.op, format: p.format,
          rs: p.rs, rt: p.rt, rd: p.rd, imm: p.imm,
          target: p.target, targetAddress: p.targetAddress,
          fromPseudo: st.pseudo,
        });
      });
    } catch (err) {
      fail(st.line, err);
    }
  }

  if (errors.length) {
    errors.sort((a, b) => a.line - b.line);
    return { instructions: [], data: [], symbols: {}, errors };
  }
  return { instructions, data, symbols, errors };
}
