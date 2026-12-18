/**
 * Derived values — computed from the store, never stored (prompt §5: currentSnapshot is a selector).
 * Use with `useSim(selectX)`; selectors that build new objects must be wrapped with useShallow or useMemo.
 */
import { useEffect, useMemo } from 'react'
import { useSim } from './simStore.js'
import { STAGES } from '../lib/mips.js'

/** pipelineResult.snapshots[currentCycle] */
export const selectSnapshot = (s) => s.pipelineResult?.snapshots?.[s.currentCycle] ?? null

/** runResult.execution.steps[currentStep] */
export const selectStep = (s) => s.runResult?.execution?.steps?.[s.currentStep] ?? null

/** Number of snapshots / steps for the active mode. */
export const selectTotal = (s) =>
  s.mode === 'pipeline' ? s.pipelineResult?.snapshots?.length ?? 0 : s.runResult?.execution?.steps?.length ?? 0

/** Current index for the active mode. */
export const selectIndex = (s) => (s.mode === 'pipeline' ? s.currentCycle : s.currentStep)

export const selectHasResults = (s) => Boolean(s.runResult || s.pipelineResult || s.compareResult)

/** Assembled program: from the latest result, else from compile. */
export const selectInstructions = (s) =>
  s.pipelineResult?.program?.instructions ?? s.runResult?.program?.instructions ?? s.compileResult?.instructions ?? null

/** Display cycle number of the current snapshot (snapshot.cycle, 1-based in the data). */
export const selectCycleNumber = (s) => selectSnapshot(s)?.cycle ?? null

/**
 * Map instruction index → stages it occupies in a snapshot: { 5: [{ stage: 'EX', valid: true, prediction }] }.
 * The same index can be in two stages at once (e.g. a loop body fetched again).
 */
export function stagesByInstruction(snapshot) {
  const map = {}
  if (!snapshot?.stages) return map
  for (const stage of STAGES) {
    const st = snapshot.stages[stage]
    if (!st) continue
    ;(map[st.index] ??= []).push({ stage, valid: st.valid !== false, prediction: st.prediction ?? null })
  }
  return map
}

/** Hook: stage map for the current snapshot. */
export function useStageMap() {
  const snap = useSim(selectSnapshot)
  return useMemo(() => stagesByInstruction(snap), [snap])
}

/**
 * Pages tied to one mode (Execution → trace; Pipeline / Datapath / Signals → pipeline) call this so
 * the toolbar transport drives the result shown on screen when both results exist.
 */
export function useModeForPage(mode) {
  const has = useSim((s) => Boolean(mode === 'pipeline' ? s.pipelineResult : s.runResult))
  useEffect(() => {
    const s = useSim.getState()
    s.setPageMode(mode)
    return () => useSim.getState().setPageMode(null)
  }, [mode])
  useEffect(() => {
    const s = useSim.getState()
    if (has && s.mode !== mode) s.setMode(mode)
  }, [mode, has])
}

export const selectFailure = (key) => (s) => s.failures?.[key] ?? (s.status === 'error' ? s.lastError : null)

/**
 * Memory view at the current cycle: .data words (from compile) + every address written so far,
 * with values replayed from snapshot.memoryAccess writes up to currentCycle.
 * Returns [{ address, value, label, initial }] sorted by address, plus the current access.
 */
export function useMemoryView() {
  const data = useSim((s) => s.compileResult?.data)
  const snapshots = useSim((s) => s.pipelineResult?.snapshots)
  const current = useSim((s) => s.currentCycle)
  const mode = useSim((s) => s.mode)
  return useMemo(() => {
    const rows = new Map()
    for (const d of data ?? []) rows.set(d.address, { address: d.address, value: d.value, label: d.label ?? null, initial: true })
    let access = null
    if (mode === 'pipeline' && snapshots) {
      for (let k = 0; k <= current && k < snapshots.length; k++) {
        const ma = snapshots[k].memoryAccess
        if (!ma) continue
        if (ma.type === 'write') {
          const prev = rows.get(ma.address)
          rows.set(ma.address, { address: ma.address, value: ma.value, label: prev?.label ?? null, initial: Boolean(prev?.initial) })
        } else if (!rows.has(ma.address)) {
          rows.set(ma.address, { address: ma.address, value: ma.value, label: null, initial: false })
        }
        if (k === current) access = ma
      }
    }
    return { rows: [...rows.values()].sort((a, b) => a.address - b.address), access }
  }, [data, snapshots, current, mode])
}
