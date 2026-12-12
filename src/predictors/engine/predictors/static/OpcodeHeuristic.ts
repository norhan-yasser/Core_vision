/**
 * Opcode Heuristic — simple opcode-only static branch-bias predictor.
 *
 * This project-defined heuristic assigns one fixed direction to each supported
 * MIPS32 base conditional branch opcode. It does not inspect register identities,
 * register values, branch history, or run-time outcomes.
 *
 * These are deliberately simple workload assumptions, not universal frequency
 * claims or probabilities measured from a benchmark suite:
 *
 *   BEQ  -> Not Taken  (equality checks are assumed to often fail)
 *   BNE  -> Taken      (inequality checks are assumed to often succeed)
 *   BGTZ -> Taken      (positive comparisons are assumed to often be true)
 *   BLEZ -> Not Taken  (non-positive comparisons are assumed to be less common)
 *   BLTZ -> Not Taken  (negative comparisons are assumed to be less common)
 *   BGEZ -> Taken      (non-negative comparisons are assumed to often be true)
 *
 * Branch-Likely and Coprocessor branch opcodes are outside this project's ISA
 * subset. update() never trains this predictor because its policy is static.
 */
import type { BranchInfo, Mips32BaseConditionalBranchOpcode } from '../../core/types/BranchInfo.js';
import { MIPS32_BASE_CONDITIONAL_BRANCH_OPCODES } from '../../core/types/BranchInfo.js';
import type { PredictorMetadata } from '../../core/types/PredictorMetadata.js';
import { StaticPredictor } from './base/StaticPredictorBase.js';

const SUPPORTED_OPCODES: ReadonlySet<string> = new Set(MIPS32_BASE_CONDITIONAL_BRANCH_OPCODES);

const OPCODE_BIAS: Readonly<Record<Mips32BaseConditionalBranchOpcode, { taken: boolean; rationale: string }>> = {
  BEQ: { taken: false, rationale: 'equality checks are assumed to often fail' },
  BNE: { taken: true, rationale: 'inequality checks are assumed to often succeed' },
  BGTZ: { taken: true, rationale: 'positive comparisons are assumed to often be true' },
  BLEZ: { taken: false, rationale: 'non-positive comparisons are assumed to be less common' },
  BLTZ: { taken: false, rationale: 'negative comparisons are assumed to be less common' },
  BGEZ: { taken: true, rationale: 'non-negative comparisons are assumed to often be true' },
};

export const OPCODE_HEURISTIC_METADATA: PredictorMetadata = {
  id: 'opcode-heuristic',
  displayName: 'Opcode Heuristic',
  family: 'static',
  description: 'Assigns a fixed Taken/Not-Taken bias to each supported base MIPS32 conditional branch opcode without inspecting operands or run-time state.',
  implementationStatus: 'complete',
  researchFidelity: 'not-a-paper-reproduction',
  enabled: true,
  defaultConfig: {},
  configSchema: [],
  capabilities: ['direction-prediction', 'opcode-bias', 'static-prediction', 'dynamic-id'],
  requiredStaticMetadata: [],
  requiredInputs: ['branch-opcode'],
  limitations: [
    'Supports only BEQ, BNE, BGTZ, BLEZ, BLTZ and BGEZ in the project teaching subset.',
    'Uses fixed opcode biases; it does not inspect register identities, register values, branch history or runtime outcomes.',
    'The bias assumptions are workload-dependent and are not calibrated probabilities or universal frequency claims.',
    'Branch-Likely and Coprocessor branches are deliberately outside the supported ISA subset.',
  ],
  paperReference: 'Project-defined opcode-bias static heuristic; not a published predictor.',
};

export class OpcodeHeuristic extends StaticPredictor {
  constructor() { super(OPCODE_HEURISTIC_METADATA); }

  protected predictCore(branch: BranchInfo) {
    const opcode = branch.opcode.trim().toUpperCase();
    if (!SUPPORTED_OPCODES.has(opcode)) {
      return {
        taken: false,
        confidence: 0.5,
        reason: `${opcode} is outside the supported simple MIPS32 branch subset; use the Not-Taken fallback.`,
      };
    }

    const bias = OPCODE_BIAS[opcode as Mips32BaseConditionalBranchOpcode];
    return {
      taken: bias.taken,
      // This is an uncalibrated directional heuristic, not a measured probability.
      confidence: 0.5,
      reason: `${opcode} has a fixed ${bias.taken ? 'Taken' : 'Not-Taken'} opcode bias because ${bias.rationale}.`,
    };
  }
}
