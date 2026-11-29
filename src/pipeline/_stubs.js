// src/pipeline/_stubs.js
// ─────────────────────────────────────────────────────────────
// نسخة مؤقتة من شغل زميلك (Exec Engine) عشان نقدر نشتغل دلوقتي.
// لما زميلك يخلص RegisterFile و executeInstruction الحقيقيين،
// هنمسح الملف ده ونعمل import من ملفاته بدل منه.
// ─────────────────────────────────────────────────────────────

export const REG_NAMES = [
  "$zero", "$at", "$v0", "$v1", "$a0", "$a1", "$a2", "$a3",
  "$t0", "$t1", "$t2", "$t3", "$t4", "$t5", "$t6", "$t7",
  "$s0", "$s1", "$s2", "$s3", "$s4", "$s5", "$s6", "$s7",
  "$t8", "$t9", "$k0", "$k1", "$gp", "$sp", "$fp", "$ra",
];

export class RegisterFile {
  constructor() { this.r = new Int32Array(32); }      // 32-bit signed
  read(n) { return this.r[n]; }
  write(n, v) { if (n !== 0) this.r[n] = v; }         // $zero ما بيتكتبش فيه
  snapshot() {
    const out = {};
    REG_NAMES.forEach((name, i) => { out[name] = this.r[i]; });
    return out;
  }
}

const zeroExt16 = (x) => x & 0xffff;

// Pure: بتحسب وترجّع بس، ما بتكتبش في أي register أو memory
export function executeInstruction(ins, a, b) {
  const res = { aluResult: 0, branchTaken: false, branchTarget: null, memAddress: null, writeData: null };
  switch (ins.op) {
    case "ADD": case "ADDU": res.aluResult = (a + b) | 0; break;
    case "SUB": case "SUBU": res.aluResult = (a - b) | 0; break;
    case "AND": res.aluResult = a & b; break;
    case "OR":  res.aluResult = a | b; break;
    case "XOR": res.aluResult = a ^ b; break;
    case "NOR": res.aluResult = ~(a | b); break;
    case "ADDI": res.aluResult = (a + ins.imm) | 0; break;
    case "ANDI": res.aluResult = a & zeroExt16(ins.imm); break;
    case "ORI":  res.aluResult = a | zeroExt16(ins.imm); break;
    case "LW": case "SW":
      res.memAddress = (a + ins.imm) | 0;
      res.writeData = b;
      break;
    case "BEQ": res.branchTaken = a === b; res.branchTarget = ins.targetAddress; break;
    case "BNE": res.branchTaken = a !== b; res.branchTarget = ins.targetAddress; break;
    case "NOP": break;
    default: throw new Error(`executeInstruction: unsupported op ${ins.op}`);
  }
  return res;
}
