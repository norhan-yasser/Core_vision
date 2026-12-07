import { sourcesOf } from "./forwarding.js";

export function detectHazard(ifId, idEx, exMem, config = {}) {
  const none = { stall: false, reason: null, producer: null, register: null };
  if (!ifId) return none;
  const { rs, rt } = sourcesOf(ifId.instr);
  const needs = (reg) => reg !== null && reg !== undefined && reg !== 0 && (reg === rs || reg === rt);

  if (idEx && idEx.instr.op === "LW" && needs(idEx.dest)) {
    return { stall: true, reason: "LOAD_USE", producer: idEx.instr, register: idEx.dest };
  }
  if (config.forwarding === false) {
    if (idEx && needs(idEx.dest)) {
      return { stall: true, reason: "RAW_NO_FORWARDING", producer: idEx.instr, register: idEx.dest };
    }
    if (exMem && needs(exMem.dest)) {
      return { stall: true, reason: "RAW_NO_FORWARDING", producer: exMem.instr, register: exMem.dest };
    }
  }
  return none;
}
