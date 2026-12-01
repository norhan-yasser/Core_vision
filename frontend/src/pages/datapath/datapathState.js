/**
 * Which datapath elements are active in one cycle — derived only from the snapshot
 * (stages, forwarding, memoryAccess, changedRegisters, stall, flush, branchResolved)
 * plus the opcode of each in-flight instruction from the compiled program.
 */
import { opInfo } from '../pipeline/events.js'

export function datapathState(snap, instrByIndex) {
  const st = snap?.stages ?? {}
  const live = (s) => Boolean(st[s] && st[s].valid !== false)
  const op = (s) => (st[s] ? opInfo(instrByIndex.get(st[s].index)?.op) : null)
  const fwd = snap?.forwarding ?? {}
  const ma = snap?.memoryAccess ?? null
  const br = snap?.branchResolved ?? null
  const idOp = op('ID')
  const exOp = op('EX')
  const wbOp = op('WB')

  return {
    IF: live('IF'),
    ID: live('ID'),
    EX: live('EX'),
    MEM: live('MEM'),
    WB: live('WB'),
    // IF
    predict: live('IF') && Boolean(st.IF?.prediction),
    predictTaken: st.IF?.prediction ? Boolean(st.IF.prediction.taken) : null,
    // ID
    idRt: live('ID') && (idOp ? idOp.usesRt : true),
    idImm: live('ID') && Boolean(idOp?.usesImm),
    // EX
    fwdA: fwd.A && fwd.A !== 'NONE' ? fwd.A : null,
    fwdB: fwd.B && fwd.B !== 'NONE' ? fwd.B : null,
    exRs: live('EX') && !exOp?.isJump,
    exRt: live('EX') && Boolean(exOp?.usesRt),
    exImm: live('EX') && Boolean(exOp?.usesImm),
    exStore: live('EX') && Boolean(exOp?.isStore),
    resolved: br,
    redirect: Boolean(br && br.correct === false),
    // MEM
    memRead: ma?.type === 'read',
    memWrite: ma?.type === 'write',
    memAccess: ma,
    memBypass: live('MEM') && !ma,
    // WB
    wbFromMem: live('WB') && Boolean(wbOp?.isLoad),
    wbWrite: live('WB') && (snap?.changedRegisters?.length ?? 0) > 0,
    written: snap?.changedRegisters ?? [],
    // hazards
    stall: Boolean(snap?.stall),
    flush: snap?.flush ?? null,
  }
}
