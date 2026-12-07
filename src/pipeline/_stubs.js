export const REG_NAMES = [
  "$zero", "$at", "$v0", "$v1", "$a0", "$a1", "$a2", "$a3",
  "$t0", "$t1", "$t2", "$t3", "$t4", "$t5", "$t6", "$t7",
  "$s0", "$s1", "$s2", "$s3", "$s4", "$s5", "$s6", "$s7",
  "$t8", "$t9", "$k0", "$k1", "$gp", "$sp", "$fp", "$ra",
];

export class RegisterFile {
  constructor() { this.r = new Int32Array(32); }
  read(n) { return this.r[n]; }
  write(n, v) { if (n !== 0) this.r[n] = v; }
  snapshot() {
    const out = {};
    REG_NAMES.forEach((name, i) => { out[name] = this.r[i]; });
    return out;
  }
}

const zeroExt16 = (x) => x & 0xffff;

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
    case "LUI":  res.aluResult = (ins.imm << 16) | 0; break;
    case "LW": case "SW":
      res.memAddress = (a + ins.imm) | 0;
      res.writeData = b;
      break;
    case "BEQ": res.branchTaken = a === b; res.branchTarget = ins.targetAddress; break;
    case "BNE": res.branchTaken = a !== b; res.branchTarget = ins.targetAddress; break;
    case "J": res.branchTaken = true; res.branchTarget = ins.targetAddress; break;
    case "JAL": res.aluResult = ins.pc + 4; res.branchTaken = true; res.branchTarget = ins.targetAddress; break;
    case "JR": res.branchTaken = true; res.branchTarget = a; break;
    case "NOP": break;
    default: throw new Error(`executeInstruction: unsupported op ${ins.op}`);
  }
  return res;
}

export class Memory {
  constructor(data = []) {
    this.words = new Map();
    for (const { address, value } of data) this.words.set(address, value | 0);
  }
  check(addr) {
    if (addr % 4 !== 0) throw new Error(`RUNTIME_ERROR: unaligned address 0x${(addr >>> 0).toString(16)}`);
  }
  loadWord(addr) { this.check(addr); return this.words.get(addr) ?? 0; }
  storeWord(addr, v) { this.check(addr); this.words.set(addr, v | 0); }
  snapshot() {
    const out = {};
    for (const [a, v] of [...this.words].sort((x, y) => x[0] - y[0])) out["0x" + (a >>> 0).toString(16).padStart(8, "0")] = v;
    return out;
  }
}

export class AlwaysTaken {
  predict() { return true; }
  update() {}
  getState() { return { type: "alwaysTaken" }; }
}

export class AlwaysNotTaken {
  predict() { return false; }
  update() {}
  getState() { return { type: "alwaysNotTaken" }; }
}

export class TwoBit {
  constructor(size = 16, init = 1) { this.table = new Array(size).fill(init); }
  index(pc) { return (pc >>> 2) % this.table.length; }
  predict(pc) { return this.table[this.index(pc)] >= 2; }
  update(pc, taken) {
    const k = this.index(pc);
    this.table[k] = taken ? Math.min(3, this.table[k] + 1) : Math.max(0, this.table[k] - 1);
  }
  getState() { return { type: "twoBit", table: [...this.table] }; }
}
