/**
 * Small public facade for MIPS branch-predictor integration.
 *
 * Applications use PipelineBranchPredictor for a live pipeline and
 * CompareBranchPredictors for resolved-trace comparisons. Dynamic IDs, branch
 * ancestry, ordering and wrong-path recovery remain internal.
 */
import type { IBranchPredictor } from '../core/interfaces/IBranchPredictor.js';
import {
  getMips32FallThroughAddress,
  type BranchInfo,
  type BranchStaticMetadata,
  type MipsBranchOpcode,
} from '../core/types/BranchInfo.js';
import type { PredictorConfig } from '../core/types/PredictorConfig.js';
import {
  BRANCH_ONLY_INPUTS,
  type PredictorInputEvent,
  type PredictorInputFeature,
} from '../core/types/PredictorInput.js';
import type { PredictorStatsSnapshot } from '../core/types/PredictorStats.js';
import { createPredictor } from '../registry/PredictorFactory.js';
import type { PredictorId } from '../registry/PredictorIds.js';
import { BranchPredictorRunner } from './BranchPredictorRunner.js';
import {
  PredictorComparisonRunner,
  type BenchmarkOptions,
  type ComparisonResult,
  type TraceRecord,
} from './PredictorComparisonRunner.js';

/** Minimum branch information accepted from a MIPS32 fetch stage. */
export interface BranchInput {
  readonly pc: number;
  readonly opcode: MipsBranchOpcode;
  readonly targetAddress: number;
  readonly sourceRegisterIndices?: readonly number[];
  readonly staticMetadata?: BranchStaticMetadata;
}

/** Opaque prediction handle. Keep it and pass the same object to update(). */
export interface PredictionTicket {
  readonly predictorId: string;
  readonly pc: number;
  readonly predictedTaken: boolean;
  /** Address selected by this prediction: targetAddress or pc + 4. */
  readonly predictedNextAddress: number;
  readonly confidence?: number;
  readonly debugInfo?: Readonly<Record<string, unknown>>;
}

export interface PipelineBranchPredictorOptions {
  readonly config?: PredictorConfig;
  /**
   * Events the simulator can provide to predictors with richer input models.
   * Defaults to the ordinary branch-only interface.
   */
  readonly availableInputs?: readonly PredictorInputFeature[];
}

export interface PipelinePredictionReport {
  readonly predictorId: string;
  readonly stats: PredictorStatsSnapshot;
  readonly pendingPredictions: number;
  readonly mpki?: number;
}

interface InternalTicket {
  readonly branch: BranchInfo;
  readonly sequence: number;
  readonly parentSequence?: number;
  readonly predictedNextAddress: number;
  readonly prediction: ReturnType<IBranchPredictor['predict']>;
}

let pipelineSequence = 0;

function validateStaticMetadata(metadata: BranchStaticMetadata): void {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new TypeError('staticMetadata must be an object.');
  }

  for (const field of ['cfgTakenProbability', 'profileTakenProbability'] as const) {
    const value = metadata[field];
    if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) {
      throw new RangeError(`staticMetadata.${field} must be a probability between 0 and 1.`);
    }
  }

  if (metadata.compilerHint !== undefined && metadata.compilerHint !== 'taken' && metadata.compilerHint !== 'not-taken') {
    throw new TypeError('staticMetadata.compilerHint must be "taken" or "not-taken".');
  }

  if (metadata.loop !== undefined) {
    if (!metadata.loop || typeof metadata.loop !== 'object' || Array.isArray(metadata.loop)) {
      throw new TypeError('staticMetadata.loop must be an object.');
    }
    if (metadata.loop.likelyTaken !== undefined && typeof metadata.loop.likelyTaken !== 'boolean') {
      throw new TypeError('staticMetadata.loop.likelyTaken must be a boolean.');
    }
    if (metadata.loop.isLoopBackEdge !== undefined && typeof metadata.loop.isLoopBackEdge !== 'boolean') {
      throw new TypeError('staticMetadata.loop.isLoopBackEdge must be a boolean.');
    }
    if (metadata.loop.expectedIterations !== undefined && (!Number.isFinite(metadata.loop.expectedIterations) || metadata.loop.expectedIterations < 0)) {
      throw new RangeError('staticMetadata.loop.expectedIterations must be a non-negative number.');
    }
  }

  if (metadata.branchClass !== undefined && !['loop', 'if', 'call', 'unknown'].includes(metadata.branchClass)) {
    throw new TypeError('staticMetadata.branchClass must be loop, if, call or unknown.');
  }
  if (metadata.programContextId !== undefined && typeof metadata.programContextId !== 'string' && typeof metadata.programContextId !== 'number') {
    throw new TypeError('staticMetadata.programContextId must be a string or number.');
  }
  if (typeof metadata.programContextId === 'number' && !Number.isFinite(metadata.programContextId)) {
    throw new TypeError('staticMetadata.programContextId must be finite.');
  }
}

function validateBranchInput(input: BranchInput): void {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('branch input must be an object.');
  }
  for (const field of ['pc', 'targetAddress'] as const) {
    const value = input[field];
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffff_ffff) {
      throw new RangeError(`${field} must be an unsigned 32-bit integer.`);
    }
  }
  if (typeof input.opcode !== 'string' || input.opcode.trim().length === 0) {
    throw new TypeError('opcode must be a non-empty string.');
  }
  if (input.sourceRegisterIndices !== undefined) {
    if (!Array.isArray(input.sourceRegisterIndices) || input.sourceRegisterIndices.some(
      (register) => !Number.isInteger(register) || register < 0 || register > 31,
    )) {
      throw new RangeError('sourceRegisterIndices must contain register indices from 0 through 31.');
    }
  }
  if (input.staticMetadata !== undefined) validateStaticMetadata(input.staticMetadata);
}

/**
 * Returns true when `address` can be reached from `start` by moving forward
 * through aligned 4-byte MIPS32 instruction addresses, including wraparound.
 * The half-address-space bound avoids interpreting the opposite direction as
 * a forward path.
 */
function isForwardInstructionAddress(start: number, address: number): boolean {
  const distance = (address - start) >>> 0;
  return distance < 0x8000_0000 && distance % 4 === 0;
}

/**
 * One predictor connected to one in-order simulator pipeline.
 *
 * Fetch: call predict(branchInput), then use ticket.predictedNextAddress.
 * Execute: call update(ticket, actualTaken).
 * The engine assigns hidden dynamic IDs, tracks branch ancestry and handles
 * wrong-path descendants after a misprediction.
 */
export class PipelineBranchPredictor {
  private readonly predictor: IBranchPredictor;
  private readonly runner: BranchPredictorRunner;
  private readonly pipelineId = ++pipelineSequence;
  private nextSequence = 1;
  private logicalCycle = 0;
  private tickets = new WeakMap<PredictionTicket, InternalTicket>();
  private readonly pending = new Map<number, { readonly ticket: PredictionTicket; readonly internal: InternalTicket }>();

  constructor(predictorId: PredictorId | string, options: PipelineBranchPredictorOptions = {}) {
    this.predictor = createPredictor(predictorId, options.config ?? {});
    this.runner = new BranchPredictorRunner(this.predictor, {
      availableInputs: options.availableInputs ?? BRANCH_ONLY_INPUTS,
    });
  }

  /** Canonical ID of the selected algorithm. */
  get predictorId(): string { return this.predictor.metadata.id; }

  /**
   * Supplies an optional ordered event such as a jump, call, return, operand,
   * memory access, fetch block or cycle-timing record.
   */
  feedInput(event: PredictorInputEvent): void {
    this.runner.feedInput(event);
  }

  /** Predicts one branch at fetch time and returns an opaque update ticket. */
  predict(input: BranchInput): PredictionTicket {
    validateBranchInput(input);
    const sequence = this.nextSequence++;
    const branch: BranchInfo = {
      ...input,
      fallThroughAddress: getMips32FallThroughAddress(input.pc),
      dynamicId: `pipeline:${this.pipelineId}:${sequence}`,
    };
    const prediction = this.runner.predict(branch);
    const predictedNextAddress = prediction.predictedTaken
      ? branch.targetAddress
      : branch.fallThroughAddress!;
    const parentSequence = this.findSpeculativeParent(branch.pc);

    const ticket: PredictionTicket = Object.freeze({
      predictorId: this.predictorId,
      pc: branch.pc,
      predictedTaken: prediction.predictedTaken,
      predictedNextAddress,
      ...(prediction.confidence === undefined ? {} : { confidence: prediction.confidence }),
      ...(prediction.debugInfo === undefined ? {} : { debugInfo: prediction.debugInfo }),
    });
    const internal: InternalTicket = {
      branch,
      sequence,
      ...(parentSequence === undefined ? {} : { parentSequence }),
      predictedNextAddress,
      prediction,
    };
    this.tickets.set(ticket, internal);
    this.pending.set(sequence, { ticket, internal });
    return ticket;
  }

  /**
   * Updates the selected predictor with the actual execute-stage outcome.
   * Calls must follow fetch order, as they do in an ordinary in-order MIPS
   * pipeline. A misprediction automatically squashes its speculative subtree.
   */
  update(ticket: PredictionTicket, actualTaken: boolean): void {
    if (typeof actualTaken !== 'boolean') throw new TypeError('actualTaken must be a boolean.');
    const internal = this.tickets.get(ticket);
    if (!internal || this.pending.get(internal.sequence)?.ticket !== ticket) {
      throw new Error('Unknown, already updated, or squashed prediction ticket.');
    }

    const oldestPendingSequence = this.pending.keys().next().value as number | undefined;
    if (oldestPendingSequence !== internal.sequence) {
      throw new Error('Branches must be updated in fetch order. Update the oldest outstanding branch first.');
    }

    const resolutionCycle = this.logicalCycle + 1;
    this.runner.update({
      branch: internal.branch,
      prediction: internal.prediction,
      actualTaken,
      resolutionCycle,
    });

    if (internal.prediction.predictedTaken !== actualTaken) {
      const descendants = this.collectDescendants(internal.sequence);
      this.runner.recover({
        branchDynamicId: internal.branch.dynamicId,
        actualTaken,
        squashedDynamicIds: descendants.map((item) => item.internal.branch.dynamicId),
        recoveryCycle: resolutionCycle,
      });
      for (const descendant of descendants) {
        this.pending.delete(descendant.internal.sequence);
        this.tickets.delete(descendant.ticket);
      }
    }

    this.pending.delete(internal.sequence);
    this.tickets.delete(ticket);
    this.logicalCycle = resolutionCycle;
  }

  /** Returns immutable aggregate statistics for the current simulation. */
  getStats(totalRetiredInstructions?: number): PipelinePredictionReport {
    if (totalRetiredInstructions !== undefined && (!Number.isSafeInteger(totalRetiredInstructions) || totalRetiredInstructions < 1)) {
      throw new RangeError('totalRetiredInstructions must be a positive safe integer.');
    }
    const stats = this.runner.stats.snapshot();
    if (totalRetiredInstructions !== undefined && totalRetiredInstructions < stats.resolvedPredictions) {
      throw new RangeError('totalRetiredInstructions cannot be smaller than the number of resolved branches.');
    }
    return Object.freeze({
      predictorId: this.predictorId,
      stats,
      pendingPredictions: this.pending.size,
      ...(totalRetiredInstructions === undefined ? {} : {
        mpki: (stats.mispredictions / totalRetiredInstructions) * 1000,
      }),
    });
  }

  /** Clears learned state, statistics and all outstanding tickets. */
  reset(): void {
    this.runner.reset();
    this.pending.clear();
    this.tickets = new WeakMap<PredictionTicket, InternalTicket>();
    this.logicalCycle = 0;
    // Keep nextSequence monotonic so a stale ticket cannot alias a later one.
  }

  /**
   * Finds the closest in-flight branch whose predicted address path contains
   * this branch PC. Since the normal API omits ordinary instruction fetches,
   * the latest in-flight branch is the conservative fallback when an exact
   * sequential address relationship cannot be inferred.
   */
  private findSpeculativeParent(branchPc: number): number | undefined {
    const entries = [...this.pending.values()].reverse();
    if (entries.length === 0) return undefined;
    const matching = entries.find(({ internal }) => isForwardInstructionAddress(internal.predictedNextAddress, branchPc));
    return (matching ?? entries[0])?.internal.sequence;
  }

  /** Collects every in-flight descendant, independent of nesting depth. */
  private collectDescendants(ancestorSequence: number): readonly { readonly ticket: PredictionTicket; readonly internal: InternalTicket }[] {
    const descendants = new Set<number>([ancestorSequence]);
    const result: Array<{ readonly ticket: PredictionTicket; readonly internal: InternalTicket }> = [];
    for (const entry of this.pending.values()) {
      const parentSequence = entry.internal.parentSequence;
      if (parentSequence !== undefined && descendants.has(parentSequence)) {
        descendants.add(entry.internal.sequence);
        if (entry.internal.sequence !== ancestorSequence) result.push(entry);
      }
    }
    return result;
  }
}

/** One predictor candidate used by CompareBranchPredictors. */
export interface PredictorSelection {
  readonly id: PredictorId | string;
  readonly config?: PredictorConfig;
}

type PredictorSelectionInput = PredictorId | string | PredictorSelection;

interface PreparedPredictorSelections {
  readonly selections: readonly PredictorSelection[];
  readonly predictors: readonly IBranchPredictor[];
}

/** Validate and construct a complete candidate set before it becomes active. */
function preparePredictorSelections(
  selections: readonly PredictorSelectionInput[],
): PreparedPredictorSelections {
  if (!Array.isArray(selections) || selections.length === 0) {
    throw new RangeError('At least one predictor must be selected.');
  }

  const seen = new Set<string>();
  const normalized = selections.map((candidate) => {
    const selection: PredictorSelection = typeof candidate === 'string'
      ? { id: candidate }
      : candidate;
    if (!selection || typeof selection !== 'object' || typeof selection.id !== 'string' || selection.id.trim().length === 0) {
      throw new TypeError('Every predictor selection must include a non-empty id.');
    }
    if (seen.has(selection.id)) throw new Error(`Predictor "${selection.id}" was selected more than once.`);
    seen.add(selection.id);
    return Object.freeze({
      id: selection.id,
      ...(selection.config === undefined ? {} : { config: Object.freeze({ ...selection.config }) }),
    });
  });

  // Construct all candidates before returning. Callers can then replace an
  // active selection atomically, without leaving a partially updated object
  // when an ID or configuration is invalid.
  const predictors = normalized.map((selection) =>
    createPredictor(selection.id, selection.config ?? {}),
  );

  return Object.freeze({
    selections: Object.freeze(normalized),
    predictors: Object.freeze(predictors),
  });
}

/** One resolved trace row. Dynamic IDs and cycles are assigned by the library. */
export interface ResolvedBranchInput extends BranchInput {
  readonly actualTaken: boolean;
  readonly resolutionCycle?: number;
  readonly inputEvents?: readonly PredictorInputEvent[];
}

/**
 * Compares independent predictor instances on the same resolved branch trace.
 *
 * Construct this class with the predictor IDs to compare, then call compare()
 * with a resolved trace. The class owns independent predictor instances and
 * resets them before each run, so repeated comparisons start from clean state.
 *
 * This is sequential trace replay, not cycle-accurate speculative execution.
 */
export class CompareBranchPredictors {
  private selections: readonly PredictorSelection[];
  private predictors: readonly IBranchPredictor[];
  private readonly defaultOptions: BenchmarkOptions;

  constructor(
    selections: readonly PredictorSelectionInput[],
    options: BenchmarkOptions = {},
  ) {
    const prepared = preparePredictorSelections(selections);
    this.selections = prepared.selections;
    this.predictors = prepared.predictors;
    this.defaultOptions = Object.freeze({ ...options });
  }

  /** Returns the selected predictor IDs in their current selection order. */
  get predictorIds(): readonly string[] {
    return Object.freeze(this.selections.map(({ id }) => id));
  }

  /**
   * Replaces the selected candidates while keeping this comparison object.
   * New predictor instances are created with clean state. If validation or
   * construction fails, the previous selection remains active unchanged.
   */
  setPredictors(selections: readonly PredictorSelectionInput[]): void {
    const prepared = preparePredictorSelections(selections);
    this.selections = prepared.selections;
    this.predictors = prepared.predictors;
  }

  /**
   * Replays `trace` through every selected predictor and returns one result
   * per candidate in current selection order. Per-call options override constructor
   * defaults; each call is independent and starts from reset predictor state.
   */
  compare(
    trace: readonly ResolvedBranchInput[],
    options: BenchmarkOptions = {},
  ): readonly ComparisonResult[] {
    if (!Array.isArray(trace)) throw new TypeError('trace must be an array.');
    const effectiveOptions: BenchmarkOptions = { ...this.defaultOptions, ...options };

    let previousCycle = 0;
    const records: TraceRecord[] = trace.map((event, index) => {
      validateBranchInput(event);
      if (typeof event.actualTaken !== 'boolean') throw new TypeError(`trace[${index}].actualTaken must be a boolean.`);
      const resolutionCycle = event.resolutionCycle ?? previousCycle + 1;
      if (!Number.isSafeInteger(resolutionCycle) || resolutionCycle < previousCycle) {
        throw new RangeError(`trace[${index}].resolutionCycle must be a non-negative, non-decreasing safe integer.`);
      }
      previousCycle = resolutionCycle;
      const branch: BranchInfo = {
        pc: event.pc,
        opcode: event.opcode,
        targetAddress: event.targetAddress,
        fallThroughAddress: getMips32FallThroughAddress(event.pc),
        dynamicId: `branch-engine:trace:${index + 1}`,
        ...(event.sourceRegisterIndices === undefined ? {} : { sourceRegisterIndices: event.sourceRegisterIndices }),
        ...(event.staticMetadata === undefined ? {} : { staticMetadata: event.staticMetadata }),
      };
      return {
        branch,
        actualTaken: event.actualTaken,
        resolutionCycle,
        ...(event.inputEvents === undefined ? {} : { inputEvents: event.inputEvents }),
      };
    });

    return new PredictorComparisonRunner().run(records, this.predictors, effectiveOptions);
  }
}
