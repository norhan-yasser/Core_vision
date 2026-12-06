/**
 * CoreVision — Instruction Execution Module Public Entry Point
 *
 * Exposes all datapath components and the golden reference simulator
 * conforming to docs/pipeline-contracts.md and docs/backend-guide.md.
 */

export {
  REG_NAMES,
  REG_NAME_TO_NUM,
  MARS_DEFAULT_GP,
  MARS_DEFAULT_SP,
  RegisterFile,
} from "./registerFile.js";

export { alu, signExt16, zeroExt16 } from "./alu.js";
export { Memory } from "./memory.js";
export { executeInstruction } from "./execute.js";
export { execute, runReference } from "./referenceSim.js";
