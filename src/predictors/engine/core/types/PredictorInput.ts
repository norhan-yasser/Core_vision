/**
 * Research Predictor Input Contracts.
 *
 * A predictor may require more than a branch PC and opcode. These feature
 * identifiers let the host simulator declare which architectural and
 * microarchitectural signals it can provide before a predictor is selected.
 */
export type PredictorInputFeature =
  | 'branch-pc'
  | 'branch-opcode'
  | 'branch-target'
  | 'branch-outcome'
  | 'unconditional-branch-outcome'
  | 'tage-context'
  | 'mpp-training-context'
  | 'instruction-stream'
  | 'register-values'
  | 'memory-accesses'
  | 'call-stack'
  | 'fetch-blocks'
  | 'branch-rank'
  | 'in-flight-window'
  | 'previous-block-identity'
  | 'global-history'
  | 'local-history'
  | 'path-history'
  | 'speculative-recovery'
  | 'cycle-timing'
  | 'prefetch-events'
  | 'compiler-hints'
  | 'profile-data';

/** Architectural values accepted from an ISA simulator or trace decoder. */
export type ArchitecturalValue = number | bigint | boolean;
export type ArchitecturalRegister = number | string;

/** Source operand captured after register renaming/read, if available. */
export interface RegisterOperand {
  readonly register: ArchitecturalRegister;
  readonly value: ArchitecturalValue;
}

/** A decoded instruction event. Non-branch instructions are intentionally supported. */
export interface InstructionInputEvent {
  readonly kind: 'instruction';
  /** Monotonic sequence number in dynamic program order. */
  readonly sequence: number;
  readonly pc: number;
  readonly opcode: string;
  readonly operationClass?: 'branch' | 'integer' | 'load' | 'store' | 'call' | 'return' | 'other';
  readonly sourceOperands?: readonly RegisterOperand[];
  readonly destinationRegister?: ArchitecturalRegister;
  readonly destinationValue?: ArchitecturalValue;
  /** Whether this instruction belongs to the architecturally correct path. */
  readonly committedPath?: boolean;
  /** The dynamic branch whose prediction window contains this instruction, if known. */
  readonly associatedBranchId?: string;
  /** Optional number of younger in-flight instances of this arithmetic operation before the branch. */
  readonly inFlightInstances?: number;
}

/** Memory operation details needed by predictors that learn from load/store idioms. */
export interface MemoryAccessInputEvent {
  readonly kind: 'memory-access';
  readonly sequence: number;
  readonly pc: number;
  readonly operation: 'load' | 'store';
  readonly effectiveAddress: number | bigint;
  readonly accessSizeBytes: 1 | 2 | 4 | 8 | 16;
  readonly value?: ArchitecturalValue;
  readonly destinationRegister?: ArchitecturalRegister;
  readonly signExtended?: boolean;
  readonly committedPath?: boolean;
  /** Dynamic branch whose prediction depends on this load, when known. */
  readonly associatedBranchId?: string;
}

/** Transfer class needed by predictors that hash selected unconditional PC/target bits. */
export type UnconditionalTransferKind =
  | 'direct-jump'
  | 'indirect-jump'
  | 'direct-call'
  | 'indirect-call'
  | 'return';

/** Every architecturally executed unconditional control transfer for path-history predictors. */
export interface UnconditionalBranchInputEvent {
  readonly kind: 'unconditional-branch';
  readonly sequence: number;
  readonly pc: number;
  readonly opcode: string;
  readonly targetAddress: number;
  /** Explicit transfer class; when omitted the consumer may infer it from opcode. */
  readonly transferKind?: UnconditionalTransferKind;
  /** False marks a wrong-path event that must not enter committed branch history. */
  readonly committedPath?: boolean;
}

/** TAGE-SC-L output needed by MPP's dedicated TAGE-history perspective. */
export interface BranchPredictionContextInputEvent {
  readonly kind: 'branch-prediction-context';
  readonly sequence: number;
  readonly dynamicId: string;
  readonly tagePrediction: boolean;
  readonly tageConfidence: 'none' | 'low' | 'medium' | 'high';
}

/** The higher-level MPP/TAGE combiner's direction and one-sided-filter decision. */
export interface MPPTrainingContextInputEvent {
  readonly kind: 'mpp-training-context';
  readonly sequence: number;
  readonly dynamicId: string;
  /** Final direction passed to MPP's speculative weight-training hook. */
  readonly overallPrediction: boolean;
  /** Bloom-filter decision captured by combine.spec_update; also controls record_mask histories. */
  readonly filtered?: boolean;
  /** Global speculative-table-update gate at spec_update time (including low-confidence throttle). */
  readonly speculativeUpdateEnabled?: boolean;
  /** Resolution-time combine.do_train result after the branch updates the outer Bloom filters. */
  readonly resolutionTrainingAllowed?: boolean;
  /** Global speculative-table-update gate after resolution-time low-confidence throttle adjustment. */
  readonly resolutionSpeculativeUpdateEnabled?: boolean;
}

/** Call/return events used to construct dynamic calling-context identities. */
export interface ControlFlowInputEvent {
  readonly kind: 'control-flow';
  readonly sequence: number;
  readonly operation: 'call' | 'return' | 'indirect-jump';
  readonly pc: number;
  readonly targetAddress: number;
  /** Distinguishes direct/indirect calls when the ISA decoder knows the target mode. */
  readonly transferKind?: UnconditionalTransferKind;
  readonly returnAddress?: number;
  readonly functionId?: string | number;
  readonly addressSpaceId?: string | number;
  readonly contextId?: string | number;
  readonly callDepth?: number;
  readonly committedPath?: boolean;
}

/** A fetch block supplied to rank-based/block predictors such as MORSL. */
export interface FetchBlockInputEvent {
  readonly kind: 'fetch-block';
  readonly blockId: string;
  readonly sequence: number;
  readonly startPc: number;
  readonly endPc: number;
  readonly fetchCycle?: number;
  readonly predictionCycle?: number;
  readonly resolutionCycle?: number;
  /** Last branch PC of the previous block when the source pipeline provides it. */
  readonly previousBlockLastBranchPc?: number;
  readonly instructions: readonly InstructionInputEvent[];
  /** Conditional branches in their actual occurrence order within this block. */
  readonly conditionalBranches: readonly {
    readonly dynamicId: string;
    readonly pc: number;
    readonly opcode: string;
    readonly targetAddress: number;
  }[];
  /** True when the supplied block follows the architecturally correct path. */
  readonly committedPath?: boolean;
}

/** Pipeline timing/recovery facts needed to reproduce ahead-pipelined designs. */
export interface PipelineInputEvent {
  readonly kind: 'pipeline';
  readonly sequence: number;
  readonly cycle: number;
  readonly stage: 'fetch' | 'decode' | 'rename' | 'execute' | 'resolve' | 'commit' | 'squash';
  readonly dynamicInstructionId: string;
  readonly associatedBranchId?: string;
  readonly committedPath?: boolean;
}


/** A prefetch lifecycle event for context-indexed predictor backing stores. */
export interface PrefetchInputEvent {
  readonly kind: 'prefetch';
  readonly sequence: number;
  readonly cycle: number;
  readonly action: 'issue' | 'complete' | 'cancel' | 'insert' | 'evict';
  readonly contextId: string | number;
  readonly patternSet?: number;
  readonly transferredEntries?: number;
  readonly success?: boolean;
}

/** A predictor input is a typed event, not an unstructured metadata bag. */
export type PredictorInputEvent =
  | InstructionInputEvent
  | MemoryAccessInputEvent
  | UnconditionalBranchInputEvent
  | BranchPredictionContextInputEvent
  | MPPTrainingContextInputEvent
  | ControlFlowInputEvent
  | FetchBlockInputEvent
  | PipelineInputEvent
  | PrefetchInputEvent;

/** Maps an event to every signal capability it supplies. */
export function getInputFeaturesForEvent(event: PredictorInputEvent): readonly PredictorInputFeature[] {
  switch (event.kind) {
    case 'instruction':
      return [...(event.sourceOperands !== undefined || event.destinationValue !== undefined ? ['instruction-stream', 'register-values'] as const : ['instruction-stream'] as const), ...(event.inFlightInstances !== undefined ? ['in-flight-window'] as const : [])];
    case 'memory-access':
      return ['memory-accesses'];
    case 'unconditional-branch':
      return ['unconditional-branch-outcome'];
    case 'branch-prediction-context':
      return ['tage-context'];
    case 'mpp-training-context':
      return ['mpp-training-context'];
    case 'control-flow':
      return ['call-stack'];
    case 'fetch-block':
      return ['fetch-blocks', 'instruction-stream'];
    case 'pipeline':
      return event.stage === 'squash'
        ? ['speculative-recovery', 'cycle-timing']
        : ['cycle-timing'];
    case 'prefetch':
      return ['prefetch-events', 'cycle-timing'];
  }
}

/** Minimal capabilities that can be represented by the legacy branch-only API. */
export const BRANCH_ONLY_INPUTS: readonly PredictorInputFeature[] = Object.freeze([
  'branch-pc',
  'branch-opcode',
  'branch-target',
  'branch-outcome',
]);


/** Runtime validation for source events crossing the simulator boundary. */
export function validatePredictorInputEvent(event: PredictorInputEvent): void {
  const sequence = 'sequence' in event ? event.sequence : -1;
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw new RangeError('Predictor input event sequence must be a non-negative safe integer.');
  }

  const validAddress = (value: number): boolean => Number.isSafeInteger(value) && value >= 0 && value <= 0xffff_ffff;
  const validId = (value: string): boolean => value.trim().length > 0;
  const validValue = (value: ArchitecturalValue): boolean =>
    typeof value === 'bigint' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

  switch (event.kind) {
    case 'instruction':
      if (!validAddress(event.pc) || !validId(event.opcode)) throw new TypeError('Instruction input requires a valid PC and non-empty opcode.');
      if (event.sourceOperands?.some((operand) => !validValue(operand.value))) throw new TypeError('Instruction source operand values must be finite architectural values.');
      if (event.destinationValue !== undefined && !validValue(event.destinationValue)) throw new TypeError('Instruction destination value is invalid.');
      if (event.associatedBranchId !== undefined && !validId(event.associatedBranchId)) throw new TypeError('Instruction associatedBranchId must be non-empty.');
      if (event.inFlightInstances !== undefined && (!Number.isInteger(event.inFlightInstances) || event.inFlightInstances < 0)) throw new RangeError('Instruction inFlightInstances must be a non-negative integer.');
      if (event.destinationRegister !== undefined && typeof event.destinationRegister !== 'string' && !Number.isInteger(event.destinationRegister)) throw new TypeError('Destination register identifier is invalid.');
      break;
    case 'unconditional-branch':
      if (!validAddress(event.pc) || !validAddress(event.targetAddress) || !validId(event.opcode)) throw new TypeError('Unconditional branch event requires a valid PC, target and opcode.');
      break;
    case 'branch-prediction-context':
      if (!validId(event.dynamicId) || typeof event.tagePrediction !== 'boolean' || !['none', 'low', 'medium', 'high'].includes(event.tageConfidence)) throw new TypeError('Branch-prediction context requires a dynamic ID, TAGE direction and valid confidence class.');
      break;
    case 'mpp-training-context':
      if (!validId(event.dynamicId) || typeof event.overallPrediction !== 'boolean' ||
          (event.filtered !== undefined && typeof event.filtered !== 'boolean') ||
          (event.speculativeUpdateEnabled !== undefined && typeof event.speculativeUpdateEnabled !== 'boolean') ||
          (event.resolutionTrainingAllowed !== undefined && typeof event.resolutionTrainingAllowed !== 'boolean') ||
          (event.resolutionSpeculativeUpdateEnabled !== undefined && typeof event.resolutionSpeculativeUpdateEnabled !== 'boolean')) {
        throw new TypeError('MPP training context requires a dynamic ID, final prediction and optional stage-specific training/filter flags.');
      }
      break;
    case 'memory-access':
      if (!validAddress(event.pc)) throw new RangeError('Memory access PC must be a valid 32-bit address.');
      if (typeof event.effectiveAddress === 'number' && (!Number.isSafeInteger(event.effectiveAddress) || event.effectiveAddress < 0)) throw new RangeError('Memory effective address is invalid.');
      if (typeof event.effectiveAddress === 'bigint' && event.effectiveAddress < 0n) throw new RangeError('Memory effective address is invalid.');
      if (event.value !== undefined && !validValue(event.value)) throw new TypeError('Memory access value is invalid.');
      if (event.associatedBranchId !== undefined && !validId(event.associatedBranchId)) throw new TypeError('Memory access associatedBranchId must be non-empty.')
      break;
    case 'control-flow':
      if (!validAddress(event.pc) || !validAddress(event.targetAddress)) throw new RangeError('Control-flow addresses must be valid 32-bit addresses.');
      if (event.returnAddress !== undefined && !validAddress(event.returnAddress)) throw new RangeError('Control-flow return address is invalid.');
      if (event.callDepth !== undefined && (!Number.isInteger(event.callDepth) || event.callDepth < 0)) throw new RangeError('Call depth must be a non-negative integer.');
      break;
    case 'fetch-block': {
      if (!validId(event.blockId) || !validAddress(event.startPc) || !validAddress(event.endPc) || event.endPc < event.startPc) throw new TypeError('Fetch block has invalid identity or address range.');
      if (!Array.isArray(event.instructions) || !Array.isArray(event.conditionalBranches)) throw new TypeError('Fetch block must contain instruction and conditional-branch arrays.');
      let previousSequence = -1;
      for (const instruction of event.instructions) {
        validatePredictorInputEvent(instruction);
        if (instruction.sequence <= previousSequence) throw new Error('Fetch-block instruction events must be in strictly increasing sequence order.');
        previousSequence = instruction.sequence;
      }
      const ids = new Set<string>();
      for (const branch of event.conditionalBranches) {
        if (!validId(branch.dynamicId) || ids.has(branch.dynamicId) || !validAddress(branch.pc) || !validAddress(branch.targetAddress) || !validId(branch.opcode)) {
          throw new TypeError('Fetch block contains an invalid or duplicate conditional branch.');
        }
        ids.add(branch.dynamicId);
      }
      break;
    }
    case 'pipeline':
      if (!Number.isSafeInteger(event.cycle) || event.cycle < 0 || !validId(event.dynamicInstructionId)) throw new TypeError('Pipeline event requires a valid cycle and dynamic instruction ID.');
      break;
    case 'prefetch':
      if (!Number.isSafeInteger(event.cycle) || event.cycle < 0) throw new RangeError('Prefetch cycle must be a non-negative safe integer.');
      if (typeof event.contextId === 'string' && !validId(event.contextId)) throw new TypeError('Prefetch context ID cannot be empty.');
      if (event.patternSet !== undefined && (!Number.isInteger(event.patternSet) || event.patternSet < 0)) throw new RangeError('Prefetch pattern set must be a non-negative integer.');
      if (event.transferredEntries !== undefined && (!Number.isInteger(event.transferredEntries) || event.transferredEntries < 0)) throw new RangeError('Transferred entry count must be a non-negative integer.');
      break;
  }
}
