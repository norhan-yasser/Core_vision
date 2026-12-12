const USES_RT = new Set(["ADD", "ADDU", "SUB", "SUBU", "AND", "OR", "XOR", "NOR", "SW", "BEQ", "BNE"]);
const USES_RS = new Set(["ADD", "ADDU", "SUB", "SUBU", "AND", "OR", "XOR", "NOR", "ADDI", "ANDI", "ORI", "LW", "SW", "BEQ", "BNE", "JR"]);

export function sourcesOf(ins) {
  return {
    rs: USES_RS.has(ins.op) ? ins.rs : null,
    rt: USES_RT.has(ins.op) ? ins.rt : null,
  };
}

export function forwardingUnit(idEx, exMem, memWb) {
  const { rs, rt } = sourcesOf(idEx.instr);
  const pick = (reg) => {
    if (reg === null || reg === undefined || reg === 0) return "NONE";
    if (exMem && exMem.dest === reg && !exMem.isLoad) return "EX_MEM";
    if (memWb && memWb.dest === reg) return "MEM_WB";
    return "NONE";
  };
  return { A: pick(rs), B: pick(rt) };
}
