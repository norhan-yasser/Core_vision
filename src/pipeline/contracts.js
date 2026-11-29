export const TIMING_RULES = Object.freeze({
  branchResolution: "EX",
  registerFile: "write-first-half, read-second-half",
  predictionStage: "IF",
  jumps: "J/JAL resolved in IF (no penalty); JR resolved in EX (flush like a branch)",
  loadUse: "1 stall cycle, then forward from MEM/WB",
  forwarding: "EX/MEM → EX has priority over MEM/WB → EX; never forward $zero",
  termination: "PC past last instruction AND all pipeline registers empty",
  textBase: 0x00400000,
  dataBase: 0x10010000,
});
