/**
 * CBP-2016 8KB TAGE-SC-L direction and path history.
 *
 * Mirrors TAGE_SC_L_TAGE::updatePathAndGlobalHistory() and calcNewPathHist()
 * from gem5's `tage_sc_l.cc` / `tage_sc_l_8KB.cc`. The reference emits two
 * history bits for direct control flow and three for indirect control flow.
 */
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { UnconditionalBranchInputEvent } from '../../../core/types/PredictorInput.js';

const GHISTORY_BITS = 1000;
const GHISTORY_MASK = (1n << BigInt(GHISTORY_BITS)) - 1n;

export interface TAGESCLHistorySnapshot {
  readonly directionHistory: bigint;
  /** The reference keeps this in a 32-bit int; the 8KB profile does not truncate it to 27 bits. */
  readonly pathHistory: number;
  readonly lastInputSequence: number;
}

export class TAGESCLHistoryState {
  private directionHistory = 0n;
  private pathHistory = 0;
  private lastInputSequence = -1;

  get direction(): bigint { return this.directionHistory; }
  get path(): bigint { return BigInt(this.pathHistory >>> 0); }

  snapshot(): TAGESCLHistorySnapshot {
    return {
      directionHistory: this.directionHistory,
      pathHistory: this.pathHistory >>> 0,
      lastInputSequence: this.lastInputSequence,
    };
  }

  restore(snapshot: TAGESCLHistorySnapshot): void {
    if ((snapshot.directionHistory & ~GHISTORY_MASK) !== 0n) {
      throw new RangeError('TAGE-SC-L direction-history snapshot exceeds the 1000-bit window.');
    }
    if (!Number.isInteger(snapshot.pathHistory) || snapshot.pathHistory < 0 || snapshot.pathHistory > 0xffff_ffff) {
      throw new RangeError('TAGE-SC-L path-history snapshot must be an unsigned 32-bit value.');
    }
    this.directionHistory = snapshot.directionHistory;
    this.pathHistory = snapshot.pathHistory | 0;
    this.lastInputSequence = snapshot.lastInputSequence;
  }

  observeConditional(branch: BranchInfo, taken: boolean): readonly number[] {
    return this.observe(branch.pc, branch.targetAddress, taken, 1);
  }

  observeUnconditional(event: UnconditionalBranchInputEvent): readonly number[] {
    if (event.committedPath === false) return [];
    if (event.sequence <= this.lastInputSequence) {
      throw new Error('TAGE-SC-L unconditional-branch events must have strictly increasing sequence numbers.');
    }
    this.lastInputSequence = event.sequence;
    const kind = event.transferKind;
    const brtype = kind === 'indirect-jump' || kind === 'indirect-call' || kind === 'return' ? 2 : 0;
    return this.observe(event.pc, event.targetAddress, true, brtype);
  }

  reset(): void {
    this.directionHistory = 0n;
    this.pathHistory = 0;
    this.lastInputSequence = -1;
  }

  private observe(pc: number, target: number, taken: boolean, brtype: 0 | 1 | 2 | 3): readonly number[] {
    if (!Number.isInteger(pc) || pc < 0 || pc > 0xffff_ffff
      || !Number.isInteger(target) || target < 0 || target > 0xffff_ffff) {
      throw new RangeError('TAGE-SC-L history addresses must be unsigned 32-bit values.');
    }
    const shiftedPc = (pc >>> 2) >>> 0;
    const shiftedTarget = (target >>> 2) >>> 0;

    // calcNewPathHist(): hash the branch PC into 7-bit chunks. Only a taken
    // indirect conditional branch (brtype 3) additionally hashes its target.
    let path = (shiftedPc ^ (shiftedPc >>> 2) ^ (shiftedPc >>> 4)) | 0;
    if (brtype === 3 && taken) path = (path ^ (shiftedTarget >>> 2) ^ (shiftedTarget >>> 4)) | 0;
    const historyBits = brtype === 2 ? 3 : 2;
    for (let index = 0; index < historyBits; index++) {
      const pathBits = path & 127;
      path >>= 1; // C++ signed-int arithmetic shift, matching the reference.
      this.pathHistory = ((this.pathHistory << 1) ^ pathBits) | 0;
    }

    // The normal (not taken-only) 8KB profile inserts two bits for direct
    // control flow and three for indirect control flow.
    let directionVector = ((shiftedPc ^ (shiftedPc >>> 2)) ^ Number(taken)) | 0;
    if (brtype === 3 && taken) directionVector = (directionVector ^ (shiftedTarget >>> 2)) | 0;
    const insertedBits: number[] = [];
    for (let index = 0; index < historyBits; index++) {
      const incoming = directionVector & 1;
      insertedBits.push(incoming);
      this.directionHistory = ((this.directionHistory << 1n) | BigInt(incoming)) & GHISTORY_MASK;
      directionVector >>>= 1;
    }
    return insertedBits;
  }
}
