import { sourcesOf } from "./forwarding.js";

export function detectHazard(ifId, idEx) {
  if (!ifId || !idEx) return { stall: false, reason: null };
  const { rs, rt } = sourcesOf(ifId.instr);
  const loadDest = idEx.instr.op === "LW" ? idEx.dest : null;
  if (loadDest !== null && loadDest !== 0 && (loadDest === rs || loadDest === rt)) {
    return { stall: true, reason: "LOAD_USE" };
  }
  return { stall: false, reason: null };
}
