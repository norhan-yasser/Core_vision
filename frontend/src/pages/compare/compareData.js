import { PREDICTORS, PREDICTOR_COLORS, predictorLabel } from '../../lib/predictors.js'

// Semantic colors from tailwind.config.js, needed as raw hex by Recharts.
export const STALL_HEX = '#FBBF24'
export const FLUSH_HEX = '#F87171'
export const SURFACE_HEX = '#0B2B26'

/**
 * One row per predictor present in runResult (accuracy) and/or compareResult (cycles).
 * Missing values stay null — the UI prints "—".
 */
export function buildRows(runResult, compareResult) {
  const run = runResult?.results ?? []
  const cmp = compareResult?.results ?? []
  const names = PREDICTORS.filter((p) => run.some((r) => r.predictor === p) || cmp.some((c) => c.predictor === p))
  // keep unknown predictor names from the server too
  for (const r of [...run, ...cmp]) if (!names.includes(r.predictor)) names.push(r.predictor)
  return names.map((p) => {
    const r = run.find((x) => x.predictor === p)
    const m = cmp.find((x) => x.predictor === p)?.metrics ?? null
    const judged = r ? (r.correct ?? 0) + (r.incorrect ?? 0) : 0
    return {
      predictor: p,
      label: predictorLabel(p),
      color: PREDICTOR_COLORS[p] ?? '#8EB69B',
      accuracy: r && judged > 0 ? r.accuracy : null,
      correct: r?.correct ?? null,
      incorrect: r?.incorrect ?? null,
      cycles: m?.totalCycles ?? null,
      CPI: m?.CPI ?? null,
      IPC: m?.IPC ?? null,
      stalls: m?.stallCycles ?? null,
      flushed: m?.flushedInstructions ?? null,
      mispredictions: m?.mispredictions ?? null,
      retired: m?.retiredInstructions ?? null,
      branches: m?.branches ?? (r ? judged : null),
    }
  })
}

/** One auto-generated sentence from the data (cycles first, accuracy when only trace data exists). */
export function summarySentence(rows, compareResult, runResult, configured) {
  const withCycles = rows.filter((r) => r.cycles !== null)
  if (compareResult && withCycles.length) {
    const winner = withCycles.find((r) => r.predictor === compareResult.winner) ?? [...withCycles].sort((a, b) => a.cycles - b.cycles)[0]
    const other =
      (configured !== winner.predictor && withCycles.find((r) => r.predictor === configured)) ||
      [...withCycles].filter((r) => r.predictor !== winner.predictor).sort((a, b) => a.cycles - b.cycles)[0]
    if (!other) return `${winner.label} was the only predictor compared: ${winner.cycles} cycles, CPI ${winner.CPI ?? '—'}.`
    const diff = other.cycles - winner.cycles
    if (diff === 0) return `${winner.label} and ${other.label} both needed ${winner.cycles} cycles on this program.`
    return `${winner.label} needed ${diff} fewer cycle${diff === 1 ? '' : 's'} than ${other.label} on this program (${winner.cycles} vs ${other.cycles}).`
  }
  const withAcc = rows.filter((r) => r.accuracy !== null)
  if (runResult && withAcc.length) {
    const winner = withAcc.find((r) => r.predictor === runResult.winner) ?? [...withAcc].sort((a, b) => b.accuracy - a.accuracy)[0]
    const other =
      (configured !== winner.predictor && withAcc.find((r) => r.predictor === configured)) ||
      [...withAcc].filter((r) => r.predictor !== winner.predictor).sort((a, b) => b.accuracy - a.accuracy)[0]
    if (!other) return `${winner.label} predicted ${winner.accuracy}% of the branches correctly.`
    const diff = Math.round((winner.accuracy - other.accuracy) * 100) / 100
    if (diff === 0) return `${winner.label} and ${other.label} are tied at ${winner.accuracy}% accuracy on this program.`
    return `${winner.label} predicted ${winner.accuracy}% of the branches correctly, ${diff} points more than ${other.label}.`
  }
  return null
}
