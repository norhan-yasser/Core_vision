/** Shared infrastructure used only by GAg and GAp. */
import { GlobalHistoryRegister } from '../../../../shared/history/GlobalHistoryRegister.js';
import type { PredictionDecision } from '../../base/GlobalHistoryPredictor.js';
import {
  AbstractBranchPredictor,
  type PendingPredictionContext,
} from '../../../../core/base/AbstractBranchPredictor.js';
import type { BranchInfo } from '../../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../../core/types/PredictorMetadata.js';
import type { PredictorInputEvent } from '../../../../core/types/PredictorInput.js';
import type { IResearchInputPredictor } from '../../../../core/interfaces/IResearchInputPredictor.js';
import { PackedCounterTable } from '../../../../shared/counters/PackedCounterTable.js';
import { requirePublishedValue } from './TwoLevelCommon.js';

export abstract class GlobalTwoLevel extends AbstractBranchPredictor implements IResearchInputPredictor {
  protected readonly history: GlobalHistoryRegister;
  protected readonly table: PackedCounterTable;
  protected readonly historyBits: number;
  protected readonly counterBits: number;
  private readonly isPanCorrelation: boolean;
  private readonly rowIndexBits: number;
  private lastUnconditionalSequence = -1;

  protected constructor(metadata: PredictorMetadata, config: Readonly<Record<string, unknown>> = {}) {
    super(metadata);
    this.historyBits = requirePublishedValue(config, 'historyBits', Number(metadata.defaultConfig.historyBits));
    this.counterBits = requirePublishedValue(config, 'counterBits', Number(metadata.defaultConfig.counterBits ?? 2));
    const initialState = requirePublishedValue(config, 'initialState', Number(metadata.defaultConfig.initialState ?? 3));
    this.isPanCorrelation = metadata.id === 'gap';
    this.rowIndexBits = this.isPanCorrelation
      ? requirePublishedValue(config, 'pcIndexBits', Number(metadata.defaultConfig.pcIndexBits ?? 4))
      : 0;
    const expectedEntries = this.isPanCorrelation
      ? (1 << this.rowIndexBits) * (1 << this.historyBits)
      : (1 << this.historyBits);
    const tableSize = this.isPanCorrelation
      ? requirePublishedValue(config, 'bptBytes', Number(metadata.defaultConfig.bptBytes ?? 1024)) * 8 / this.counterBits
      : expectedEntries;
    if (tableSize !== expectedEntries) {
      throw new RangeError(`The selected history and PC-index widths require exactly ${expectedEntries} pattern counters.`);
    }
    this.history = new GlobalHistoryRegister(this.historyBits);
    this.table = new PackedCounterTable(expectedEntries, this.counterBits, initialState);
  }

  /** Computes a direction from the current global history before this branch. */
  protected predictCore(branch: BranchInfo, history: bigint): PredictionDecision {
    const historyIndex = Number(history & ((1n << BigInt(this.historyBits)) - 1n));
    const pcWordAddress = branch.pc >>> 2;
    const row = this.isPanCorrelation
      ? pcWordAddress & ((1 << this.rowIndexBits) - 1)
      : 0;
    const index = (row << this.historyBits) | historyIndex;
    const counter = this.table.read(index);
    return {
      taken: counter >= 2,
      state: { index, historyIndex, row },
      debugInfo: {
        globalHistory: history.toString(2).padStart(this.historyBits, '0'),
        historyIndex,
        pcRow: row,
        patternIndex: index,
        counter,
        organization: this.metadata.id,
      },
    };
  }

  predict(branch: BranchInfo) {
    this.validatePredictionRequest(branch);
    const checkpoint = this.history.snapshot();
    const decision = this.predictCore(branch, checkpoint);
    this.history.push(decision.taken);
    return this.issuePrediction(branch, decision.taken, {
      ...(decision.confidence === undefined ? {} : { confidence: decision.confidence }),
      ...(decision.debugInfo === undefined ? {} : { debugInfo: decision.debugInfo }),
      checkpoint,
      state: decision.state,
    });
  }

  /**
   * Adds an unconditional branch to the global branch-history stream.
   * Both GAg and Pan's GAp include unconditional control transfers as Taken
   * events; GAp additionally uses the current conditional-branch PC as a row.
   */
  consumeInput(event: PredictorInputEvent): void {
    // The runner may broadcast a mixed stream of research inputs. This
    // predictor only consumes unconditional control transfers; unrelated
    // event kinds are intentionally ignored rather than treated as errors.
    if (event.kind !== 'unconditional-branch') return;
    if (event.sequence <= this.lastUnconditionalSequence) {
      throw new Error('Unconditional-branch events must have strictly increasing sequence numbers.');
    }
    this.lastUnconditionalSequence = event.sequence;
    if (event.committedPath !== false) this.history.push(true);
  }

  update(resolution: BranchResolution): void {
    const context = this.validateResolution(resolution);
    this.updateCore(context, resolution);
    this.resolvePending(resolution);
  }

  recover(recovery: PredictorRecovery): void {
    const context = this.validateRecovery(recovery);
    if (typeof context.checkpoint !== 'bigint') {
      throw new Error('Missing global-history checkpoint for recovery.');
    }
    this.history.restore(context.checkpoint);
    this.history.push(recovery.actualTaken);
    this.recoverCore(context, recovery);
    this.finishRecovery(recovery);
  }

  reset(): void {
    this.history.reset();
    this.lastUnconditionalSequence = -1;
    this.table.reset();
    this.resetCore();
    this.clearPending();
  }

  protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
    const index = (context.state as { index: number }).index;
    this.table.update(index, resolution.actualTaken);
  }

  protected recoverCore(_context: PendingPredictionContext, _recovery: PredictorRecovery): void {}
  protected resetCore(): void {}

  get globalHistory(): bigint {
    return this.history.value;
  }
}
