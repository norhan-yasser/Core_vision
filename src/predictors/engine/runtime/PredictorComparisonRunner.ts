/**
 * Deterministic predictor benchmarking and fair comparison.
 *
 * Warm-up events train predictor state but are excluded from measured accuracy.
 * The runner is deliberately sequential: this benchmark measures direction
 * accuracy on resolved branch streams, not speculative pipeline timing.
 */
import { getMips32FallThroughAddress, type BranchInfo } from '../core/types/BranchInfo.js';
import type { IBranchPredictor } from '../core/interfaces/IBranchPredictor.js';
import { isResearchInputPredictor } from '../core/interfaces/IResearchInputPredictor.js';
import type { PredictorConfig } from '../core/types/PredictorConfig.js';
import { BRANCH_ONLY_INPUTS, getInputFeaturesForEvent, validatePredictorInputEvent, type PredictorInputEvent, type PredictorInputFeature } from '../core/types/PredictorInput.js';
import type { PredictorStatsSnapshot } from '../core/types/PredictorStats.js';
import { BranchPredictorRunner } from './BranchPredictorRunner.js';
import { estimatePredictorStorage, type PredictorStorageEstimate } from './StorageEstimator.js';

/** One resolved branch event in a deterministic comparison trace. */
export interface TraceRecord {
  readonly branch: BranchInfo;
  readonly actualTaken: boolean;
  readonly resolutionCycle: number;
  /** Optional ordered non-conditional events (e.g. unconditional jumps) preceding this branch. */
  readonly inputEvents?: readonly PredictorInputEvent[];
}

export interface BenchmarkOptions {
  /** Number of initial branches used for training and excluded from measured metrics. Default: 0. */
  readonly warmupBranches?: number;
  /** Optional cap on measured branches. Defaults to the remainder of the trace. */
  readonly measuredBranches?: number;
  /** Number of retired instructions in the measured region, required for MPKI. */
  readonly measuredInstructionCount?: number;
  /** Per-predictor storage-estimator configuration. */
  readonly storageConfigByPredictor?: Readonly<Record<string, PredictorConfig>>;
  /** Optional storage configuration aligned with the candidate array; takes precedence over ID lookup. */
  readonly storageConfigByCandidate?: readonly PredictorConfig[];
  /** Include per-static-PC counters in the measured snapshot. Default: true. */
  readonly includePerPc?: boolean;
  /** Explicit source capabilities; by default inferred from branch-only fields plus trace inputEvents. */
  readonly availableInputs?: readonly PredictorInputFeature[];
}

/** One predictor's measured statistics and documented logical storage estimate. */
export interface ComparisonResult {
  readonly predictorId: string;
  /** Zero-based position in the supplied candidate list; preserves the constructor selection order. */
  readonly candidateIndex: number;
  readonly stats: PredictorStatsSnapshot;
  readonly warmupBranches: number;
  readonly measuredBranches: number;
  readonly measuredInstructionCount?: number;
  readonly mpki?: number;
  readonly storage?: PredictorStorageEstimate;
  readonly storageError?: string;
}

function validateTrace(trace: readonly TraceRecord[]): void {
  if (!Array.isArray(trace)) throw new TypeError('trace must be an array.');
  const ids = new Set<string>();
  let previousCycle = -1;
  let previousInputSequence = -1;
  for (let index = 0; index < trace.length; index += 1) {
    const event = trace[index];
    if (!event || typeof event !== 'object') throw new TypeError(`trace[${index}] must be an object.`);
    const branch = event.branch;
    if (!branch || typeof branch !== 'object') throw new TypeError(`trace[${index}].branch is required.`);
    if (typeof branch.dynamicId !== 'string' || branch.dynamicId.trim().length === 0) throw new TypeError(`trace[${index}] has an empty dynamicId.`);
    if (ids.has(branch.dynamicId)) throw new Error(`Duplicate dynamicId in trace: ${branch.dynamicId}.`);
    ids.add(branch.dynamicId);
    for (const [field, value] of [['pc', branch.pc], ['targetAddress', branch.targetAddress]] as const) {
      if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) throw new RangeError(`trace[${index}].branch.${field} must be an unsigned 32-bit integer.`);
    }
    if (branch.fallThroughAddress !== undefined) {
      if (!Number.isInteger(branch.fallThroughAddress) || branch.fallThroughAddress < 0 || branch.fallThroughAddress > 0xffff_ffff) throw new RangeError(`trace[${index}].branch.fallThroughAddress must be an unsigned 32-bit integer.`);
      if (branch.fallThroughAddress !== getMips32FallThroughAddress(branch.pc)) throw new RangeError(`trace[${index}].branch.fallThroughAddress must equal pc + 4 for MIPS32.`);
    }
    if (typeof branch.opcode !== 'string' || branch.opcode.trim().length === 0) throw new TypeError(`trace[${index}].branch.opcode must be a non-empty string.`);
    if (typeof event.actualTaken !== 'boolean') throw new TypeError(`trace[${index}].actualTaken must be boolean.`);
    if (!Number.isSafeInteger(event.resolutionCycle) || event.resolutionCycle < 0) throw new RangeError(`trace[${index}].resolutionCycle must be a non-negative safe integer.`);
    if (event.resolutionCycle < previousCycle) throw new RangeError('trace resolutionCycle values must be non-decreasing.');
    previousCycle = event.resolutionCycle;
    if (event.inputEvents !== undefined) {
      if (!Array.isArray(event.inputEvents)) throw new TypeError(`trace[${index}].inputEvents must be an array.`);
      for (const inputEvent of event.inputEvents) {
        validatePredictorInputEvent(inputEvent);
        if (inputEvent.sequence <= previousInputSequence) throw new RangeError('Trace input event sequence values must be strictly increasing.');
        previousInputSequence = inputEvent.sequence;
      }
    }
  }
}

function validateOptions(traceLength: number, options: BenchmarkOptions): { warmup: number; measured: number } {
  const warmup = options.warmupBranches ?? 0;
  if (!Number.isSafeInteger(warmup) || warmup < 0 || warmup > traceLength) throw new RangeError('warmupBranches must be an integer between 0 and trace length.');
  const available = traceLength - warmup;
  const measured = options.measuredBranches ?? available;
  if (!Number.isSafeInteger(measured) || measured < 0 || measured > available) throw new RangeError('measuredBranches must be an integer between 0 and the trace events remaining after warm-up.');
  const instructionCount = options.measuredInstructionCount;
  if (instructionCount !== undefined && (!Number.isSafeInteger(instructionCount) || instructionCount < 1)) throw new RangeError('measuredInstructionCount must be a positive safe integer.');
  if (instructionCount !== undefined && measured === 0) throw new RangeError('measuredInstructionCount cannot be supplied when measuredBranches is zero.');
  if (instructionCount !== undefined && instructionCount < measured) throw new RangeError('measuredInstructionCount cannot be smaller than measuredBranches.');
  return { warmup, measured };
}

/** Runs an identical trace through independent predictor instances. */
export class PredictorComparisonRunner {
  /** Resets candidates, applies warm-up, and returns metrics for the measurement window only. */
  run(trace: readonly TraceRecord[], predictors: readonly IBranchPredictor[], options: BenchmarkOptions = {}): readonly ComparisonResult[] {
    validateTrace(trace);
    if (!Array.isArray(predictors)) throw new TypeError('predictors must be an array.');
    const { warmup, measured } = validateOptions(trace.length, options);
    const window = trace.slice(warmup, warmup + measured);
    const instances = new Set<IBranchPredictor>();
    const inferredInputs = new Set<PredictorInputFeature>(BRANCH_ONLY_INPUTS);
    for (const event of trace) for (const input of event.inputEvents ?? []) for (const feature of getInputFeaturesForEvent(input)) inferredInputs.add(feature);
    const availableInputs = options.availableInputs ?? [...inferredInputs];
    for (const predictor of predictors) {
      if (!predictor || typeof predictor.reset !== 'function' || typeof predictor.predict !== 'function') throw new TypeError('Every benchmark candidate must implement IBranchPredictor.');
      if (instances.has(predictor)) throw new Error(`The same predictor instance was supplied more than once: ${predictor.metadata.id}. Create independent instances for fair comparison.`);
      instances.add(predictor);
    }

    return predictors.map((predictor, candidateIndex) => {
      predictor.reset();
      const runner = new BranchPredictorRunner(predictor, { availableInputs });
      // Warm-up is intentionally trained through the same lifecycle as measured events.
      for (const event of trace.slice(0, warmup)) this.consume(runner, event);

      let correct = 0;
      let mispredictions = 0;
      const perPc: Record<string, { resolved: number; correct: number; mispredictions: number }> = {};
      for (const event of window) {
        const prediction = this.consume(runner, event);
        const key = `0x${event.branch.pc.toString(16).padStart(8, '0')}`;
        const pc = perPc[key] ?? { resolved: 0, correct: 0, mispredictions: 0 };
        pc.resolved += 1;
        if (prediction === event.actualTaken) { correct += 1; pc.correct += 1; }
        else { mispredictions += 1; pc.mispredictions += 1; }
        perPc[key] = pc;
      }
      const accuracy = measured === 0 ? 0 : (correct / measured) * 100;
      const stats: PredictorStatsSnapshot = Object.freeze({
        predictionsIssued: measured,
        resolvedPredictions: measured,
        correctPredictions: correct,
        mispredictions,
        squashedPredictions: 0,
        accuracy,
        mispredictionRate: measured === 0 ? 0 : (mispredictions / measured) * 100,
        ...(options.includePerPc === false ? {} : { perPc: Object.freeze(perPc) }),
      });
      const config = options.storageConfigByCandidate?.[candidateIndex]
        ?? options.storageConfigByPredictor?.[predictor.metadata.id]
        ?? {};
      let storage: PredictorStorageEstimate | undefined;
      let storageError: string | undefined;
      try { storage = estimatePredictorStorage(predictor.metadata.id, config); }
      catch (error) { storageError = error instanceof Error ? error.message : String(error); }
      return Object.freeze({
        predictorId: predictor.metadata.id,
        candidateIndex,
        stats,
        warmupBranches: warmup,
        measuredBranches: measured,
        ...(options.measuredInstructionCount === undefined ? {} : {
          measuredInstructionCount: options.measuredInstructionCount,
          mpki: (mispredictions / options.measuredInstructionCount) * 1000,
        }),
        ...(storage === undefined ? {} : { storage }),
        ...(storageError === undefined ? {} : { storageError }),
      });
    });
  }

  private consume(runner: BranchPredictorRunner, event: TraceRecord): boolean {
    for (const inputEvent of event.inputEvents ?? []) {
      const eventFeatures = getInputFeaturesForEvent(inputEvent);
      const declaredInputs = new Set([
        ...(runner.predictor.metadata.requiredInputs ?? []),
        ...(runner.predictor.metadata.optionalInputs ?? []),
      ]);
      const suppliesDeclaredInput = eventFeatures.some((feature) => declaredInputs.has(feature));

      // A combined trace may contain a superset of events. Deliver only events
      // that this candidate declares; otherwise unrelated event kinds can
      // trigger errors in narrow consumers such as GAg/GAp.
      if (isResearchInputPredictor(runner.predictor) && suppliesDeclaredInput) {
        runner.feedInput(inputEvent);
        continue;
      }

      const acceptsControlFlow = typeof runner.predictor.observeControlFlow === 'function'
        && eventFeatures.some((feature) => runner.predictor.metadata.optionalInputs?.includes(feature));
      if (acceptsControlFlow && (inputEvent.kind === 'unconditional-branch' || inputEvent.kind === 'control-flow')) {
        runner.feedInput(inputEvent);
      }
    }
    const prediction = runner.predict(event.branch);
    runner.update({ branch: event.branch, prediction, actualTaken: event.actualTaken, resolutionCycle: event.resolutionCycle });
    if (prediction.predictedTaken !== event.actualTaken) {
      runner.recover({ branchDynamicId: event.branch.dynamicId, actualTaken: event.actualTaken, squashedDynamicIds: [], recoveryCycle: event.resolutionCycle });
    }
    return prediction.predictedTaken;
  }
}
