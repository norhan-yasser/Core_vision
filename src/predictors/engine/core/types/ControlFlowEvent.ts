/**
 * Non-conditional control-flow event supplied by the simulator.
 *
 * The ordinary branch API remains sufficient for conditional direction
 * prediction. Predictors such as CBP2025 TAGE-SC can additionally consume
 * unconditional jumps, indirect transfers and returns to reconstruct the
 * richer path/local histories used by the published design.
 */
export type NonConditionalControlFlowKind = 'direct' | 'indirect' | 'return';

export interface NonConditionalControlFlowEvent {
  /** Unique dynamic event ID; used to reject duplicates and support rollback. */
  readonly dynamicId: string;
  /** Unsigned 32-bit address of the transfer instruction. */
  readonly pc: number;
  /** Actual or predicted next PC for this unconditional transfer. */
  readonly nextAddress: number;
  /** `direct` means a direct jump/call; indirect and return affect IMLI differently. */
  readonly kind: NonConditionalControlFlowKind;
}
