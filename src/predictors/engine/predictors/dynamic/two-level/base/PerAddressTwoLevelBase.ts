/** Shared infrastructure used only by PAg and PAp. */
import {
  AbstractBranchPredictor,
  type PendingPredictionContext,
} from '../../../../core/base/AbstractBranchPredictor.js';
import { getMips32FallThroughAddress, type BranchInfo } from '../../../../core/types/BranchInfo.js';
import type { BranchResolution } from '../../../../core/types/BranchResolution.js';
import type { PredictorRecovery } from '../../../../core/types/PredictorRecovery.js';
import type { PredictorMetadata } from '../../../../core/types/PredictorMetadata.js';
import type { PredictorInputEvent } from '../../../../core/types/PredictorInput.js';
import type { IResearchInputPredictor } from '../../../../core/interfaces/IResearchInputPredictor.js';
import {
  TaggedBranchHistoryTable,
  type TaggedBranchHistorySnapshot,
} from '../../../../shared/history/TaggedBranchHistoryTable.js';
import { PackedCounterTable } from '../../../../shared/counters/PackedCounterTable.js';
import { requirePublishedValue } from './TwoLevelCommon.js';

export abstract class PerAddressTwoLevel extends AbstractBranchPredictor implements IResearchInputPredictor {
  protected readonly historyBits: number;
  protected readonly counterBits: number;
  protected readonly bht: TaggedBranchHistoryTable;
  protected readonly sharedPatternTable?: PackedCounterTable;
  private readonly privatePattern: boolean;
  private readonly privatePatternTableByDynamicId = new Map<string, PackedCounterTable>();
  private lastUnconditionalSequence = -1;

  protected constructor(metadata: PredictorMetadata, config: Readonly<Record<string, unknown>> = {}) {
    super(metadata);
    this.historyBits = requirePublishedValue(config, 'historyBits', Number(metadata.defaultConfig.historyBits));
    this.counterBits = requirePublishedValue(config, 'counterBits', Number(metadata.defaultConfig.counterBits ?? 2));
    const bhtEntries = requirePublishedValue(config, 'bhtEntries', Number(metadata.defaultConfig.bhtEntries ?? 1024));
    const bhtAssociativity = requirePublishedValue(config, 'bhtAssociativity', Number(metadata.defaultConfig.bhtAssociativity ?? 4));
    if ((bhtEntries & (bhtEntries - 1)) !== 0 || (bhtAssociativity & (bhtAssociativity - 1)) !== 0 || bhtEntries % bhtAssociativity !== 0) {
      throw new RangeError('BHT entries and associativity must be compatible powers of two.');
    }
    const initialState = requirePublishedValue(config, 'initialState', Number(metadata.defaultConfig.initialState ?? 3));
    this.privatePattern = metadata.id === 'pap';
    const phtSize = 1 << this.historyBits;
    if (this.privatePattern) {
      this.bht = new TaggedBranchHistoryTable({
        entries: bhtEntries,
        associativity: bhtAssociativity,
        historyBits: this.historyBits,
        initialHistory: 'ones',
        createPrivatePatternTable: () => new PackedCounterTable(phtSize, this.counterBits, initialState),
      });
    } else {
      this.bht = new TaggedBranchHistoryTable({
        entries: bhtEntries,
        associativity: bhtAssociativity,
        historyBits: this.historyBits,
        initialHistory: 'ones',
      });
      this.sharedPatternTable = new PackedCounterTable(phtSize, this.counterBits, initialState);
    }
  }

  /**
   * The practical Yeh–Patt BHT stores addresses of conditional and
   * unconditional branches. An unconditional branch is always Taken, so it
   * allocates/touches its tagged BHT record and shifts a one into that
   * address's local history; it does not train a conditional PHT counter.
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
    if (event.committedPath === false) return;
    const lookup = this.bht.lookup(event.pc);
    this.bht.pushHistory(lookup.entryIndex, lookup.tag, true);
  }

  /**
   * Makes a prediction from the selected per-address history register.
   * The BHT miss path uses the paper's backward-taken/forward-not-taken
   * default. On a BHT hit, the selected A2 counter supplies the direction.
   * The predicted direction is shifted into the local BHR immediately.
   */
  predict(branch: BranchInfo) {
    this.validatePredictionRequest(branch);
    const checkpoint = this.bht.snapshot();
    const lookup = this.bht.lookup(branch.pc);
    const history = lookup.entry.history;
    const patternIndex = Number(history & ((1n << BigInt(this.historyBits)) - 1n));
    const patternTable = this.privatePattern
      ? lookup.entry.privatePatternTable!
      : this.sharedPatternTable!;
    const counter = patternTable.read(patternIndex);
    const predictionSource = lookup.miss ? 'bht-miss-btfnt' : 'pattern-table';
    const fallThroughAddress = branch.fallThroughAddress ?? getMips32FallThroughAddress(branch.pc);
    const taken = lookup.miss ? branch.targetAddress < fallThroughAddress : counter >= 2;

    if (this.privatePattern) this.privatePatternTableByDynamicId.set(branch.dynamicId, patternTable);
    const state = {
      entryIndex: lookup.entryIndex,
      tag: lookup.tag,
      patternIndex,
      predictionSource,
      predictedTaken: taken,
    };
    this.bht.pushHistory(lookup.entryIndex, lookup.tag, taken);

    return this.issuePrediction(branch, taken, {
      checkpoint,
      state,
      debugInfo: {
        localHistory: history.toString(2).padStart(this.historyBits, '0'),
        nextLocalHistory: this.bht.getMatching(lookup.entryIndex, lookup.tag)?.history
          .toString(2).padStart(this.historyBits, '0'),
        patternIndex,
        counter,
        bhtEntry: lookup.entryIndex,
        bhtTag: lookup.tag,
        bhtMiss: lookup.miss,
        predictionSource,
        organization: this.metadata.id,
        patternTableEntries: 1 << this.historyBits,
        patternTableSharing: this.privatePattern ? 'private-per-resident-bht-way' : 'shared-across-bht-entries',
      },
    });
  }

  update(resolution: BranchResolution): void {
    const context = this.validateResolution(resolution);
    this.updateCore(context, resolution);
    const outcome = this.resolvePending(resolution);
    if (this.privatePattern && outcome.correct) {
      this.privatePatternTableByDynamicId.delete(context.branch.dynamicId);
    }
  }

  /**
   * Restores the pre-prediction BHT checkpoint and inserts the actual outcome.
   * PHT training is performed at resolution and is intentionally not repeated
   * during recovery. For a PAp BHT miss, retain the newly trained private PHT
   * when the pre-allocation BHT snapshot is restored and the branch is
   * allocated again.
   */
  recover(recovery: PredictorRecovery): void {
    const context = this.validateRecovery(recovery);
    if (!context.checkpoint || typeof context.checkpoint !== 'object' || !('entries' in context.checkpoint)) {
      throw new Error('Missing tagged-BHT checkpoint for recovery.');
    }
    const trainedPrivateTable = this.privatePattern
      ? this.privatePatternTableByDynamicId.get(recovery.branchDynamicId)
      : undefined;

    this.bht.restore(context.checkpoint as TaggedBranchHistorySnapshot);
    const lookup = this.bht.lookup(context.branch.pc);
    if (this.privatePattern && trainedPrivateTable) {
      this.bht.setPrivatePatternTable(lookup.entryIndex, lookup.tag, trainedPrivateTable);
    }
    this.bht.pushHistory(lookup.entryIndex, lookup.tag, recovery.actualTaken);

    this.privatePatternTableByDynamicId.delete(recovery.branchDynamicId);
    for (const dynamicId of recovery.squashedDynamicIds) {
      this.privatePatternTableByDynamicId.delete(dynamicId);
    }
    this.finishRecovery(recovery);
  }

  reset(): void {
    this.bht.reset();
    this.sharedPatternTable?.reset();
    this.privatePatternTableByDynamicId.clear();
    this.lastUnconditionalSequence = -1;
    this.clearPending();
  }

  protected updateCore(context: PendingPredictionContext, resolution: BranchResolution): void {
    const state = context.state as { patternIndex: number };
    if (this.privatePattern) {
      const patternTable = this.privatePatternTableByDynamicId.get(context.branch.dynamicId);
      if (!patternTable) {
        throw new Error(`Missing PAp private PHT checkpoint for ${context.branch.dynamicId}.`);
      }
      patternTable.update(state.patternIndex, resolution.actualTaken);
    } else {
      this.sharedPatternTable!.update(state.patternIndex, resolution.actualTaken);
    }
  }
}
