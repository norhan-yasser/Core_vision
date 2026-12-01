import { useMemo } from 'react'
import { useSim } from '../../store/simStore.js'
import { tableIndex } from '../../lib/predictors.js'

/**
 * Builds one view model for the Predictor page from either data source.
 *
 *  trace    → runResult.results[sel].perBranch[currentBranch] (stateBefore / stateAfter)
 *  pipeline → pipelineResult.snapshots[currentCycle].predictorState + branchResolved
 *
 * Everything returned comes from the data; the only derived number is the table index for the
 * pipeline view (the formula the page also prints), and the trace view prefers perBranch.index.
 *
 * Returned shape:
 * {
 *   predictor, state, prevState, formulaState,
 *   branch: { n, pc, text, target, stage } | null,
 *   predicted, actual, correct, pending,
 *   usedIndex, size, history: [{ n, correct, predicted, actual }], stepKey
 * }
 */
export function usePredictorView(view, selectedPredictor) {
  const runResult = useSim((s) => s.runResult)
  const pipelineResult = useSim((s) => s.pipelineResult)
  const currentBranch = useSim((s) => s.currentBranch)
  const currentCycle = useSim((s) => s.currentCycle)
  const configPredictor = useSim((s) => s.config.predictor)
  const tableSize = useSim((s) => s.config.tableSize)

  return useMemo(() => {
    if (view === 'trace') {
      const results = runResult?.results ?? []
      const sel = results.find((r) => r.predictor === selectedPredictor) ?? results[0]
      if (!sel) return null
      const per = sel.perBranch ?? []
      const pb = per[currentBranch] ?? null
      const tr = runResult?.trace?.[currentBranch] ?? null
      const instr = (runResult?.program?.instructions ?? []).find((i) => i.pc === pb?.pc)
      const state = pb?.stateAfter ?? null
      const size = state?.table?.length ?? state?.localTable?.length ?? tableSize
      return {
        predictor: sel.predictor,
        result: sel,
        state,
        prevState: pb?.stateBefore ?? null,
        formulaState: pb?.stateBefore ?? null,
        branch: pb ? { n: pb.n, pc: pb.pc, text: tr?.text ?? instr?.text ?? null, target: tr?.target ?? instr?.targetAddress ?? null, stage: null } : null,
        predicted: pb?.predicted ?? null,
        actual: pb?.actual ?? null,
        correct: pb?.correct ?? null,
        pending: false,
        usedIndex: pb ? pb.index ?? tableIndex(pb.stateBefore, pb.pc, size) : null,
        size,
        total: per.length,
        position: currentBranch,
        history: per.slice(0, currentBranch + 1).map((x) => ({ n: x.n, correct: x.correct, predicted: x.predicted, actual: x.actual })),
        stepKey: `t-${sel.predictor}-${currentBranch}`,
      }
    }

    if (view === 'pipeline') {
      const snaps = pipelineResult?.snapshots ?? []
      const snap = snaps[currentCycle]
      if (!snap) return null
      const prev = currentCycle > 0 ? snaps[currentCycle - 1] : null
      const instructions = pipelineResult?.program?.instructions ?? []
      const state = snap.predictorState ?? null
      const prevState = prev?.predictorState ?? null
      const size = state?.table?.length ?? state?.localTable?.length ?? tableSize
      const predictor = state?.type ?? configPredictor

      // history: every branch resolved up to now
      const history = []
      for (let k = 0; k <= currentCycle && k < snaps.length; k++) {
        const br = snaps[k].branchResolved
        if (br) history.push({ n: history.length + 1, correct: br.correct, predicted: br.predicted, actual: br.actual, cycle: snaps[k].cycle })
      }

      let branch = null
      let predicted = null
      let actual = null
      let correct = null
      let pending = false
      let formulaState = state
      const br = snap.branchResolved
      if (br) {
        const ins = instructions.find((i) => i.pc === br.pc)
        branch = { n: history.length, pc: br.pc, text: ins?.text ?? null, target: ins?.targetAddress ?? null, stage: 'EX' }
        predicted = br.predicted
        actual = br.actual
        correct = br.correct
        formulaState = prevState ?? state // the update used the state from before this cycle
      } else {
        // newest branch still in flight (IF is the newest stage)
        for (const stage of ['IF', 'ID', 'EX']) {
          const st = snap.stages?.[stage]
          if (st && st.prediction && st.valid !== false) {
            const ins = instructions.find((i) => i.index === st.index)
            branch = { n: null, pc: ins?.pc ?? null, text: st.text ?? ins?.text ?? null, target: ins?.targetAddress ?? null, stage }
            predicted = st.prediction.taken
            pending = true
            break
          }
        }
      }
      return {
        predictor,
        result: null,
        state,
        prevState,
        formulaState,
        branch,
        predicted,
        actual,
        correct,
        pending,
        usedIndex: branch?.pc != null ? tableIndex(formulaState, branch.pc, size) : null,
        size,
        total: snaps.length,
        position: currentCycle,
        cycle: snap.cycle,
        history,
        stepKey: `p-${currentCycle}`,
      }
    }
    return null
  }, [view, selectedPredictor, runResult, pipelineResult, currentBranch, currentCycle, configPredictor, tableSize])
}

/** Indices whose value differs between two arrays (entries updated this step). */
export function changedIndexes(before, after) {
  const out = new Set()
  if (!Array.isArray(before) || !Array.isArray(after)) return out
  after.forEach((v, i) => {
    if (before[i] !== v) out.add(i)
  })
  return out
}
