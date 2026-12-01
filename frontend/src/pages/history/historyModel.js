import { predictorLabel } from '../../lib/predictors.js'
import { firstLine } from '../../lib/format.js'

export const MODE_ROUTE = { pipeline: '/pipeline', trace: '/execution', compare: '/compare' }
export const MODE_LABEL = { pipeline: 'Pipeline', trace: 'Trace', compare: 'Compare' }

export const programName = (e) => e.sampleName ?? firstLine(e.source)

/**
 * Headline numbers of an entry (per mode, see historyStore.js):
 *  pipeline → its metrics; trace → winner's accuracy (no cycles); compare → winner's values.
 */
export function summarize(e) {
  const m = e.metrics ?? {}
  if (e.mode === 'pipeline') {
    return {
      predictors: [m.predictor ?? e.config?.predictor].filter(Boolean),
      winner: null,
      accuracy: m.branches ? m.accuracy ?? null : null,
      CPI: m.CPI ?? null,
      cycles: m.totalCycles ?? null,
      metrics: m,
    }
  }
  const results = Array.isArray(m.results) ? m.results : []
  const w = results.find((r) => r.predictor === m.winner) ?? null
  if (e.mode === 'trace') {
    const judged = w ? (w.correct ?? 0) + (w.incorrect ?? 0) : 0
    return {
      predictors: results.map((r) => r.predictor),
      winner: m.winner ?? null,
      accuracy: w && judged > 0 ? w.accuracy : null,
      CPI: null,
      cycles: null,
      metrics: { instructions: m.instructions, branches: m.branches },
    }
  }
  return {
    predictors: results.map((r) => r.predictor),
    winner: m.winner ?? null,
    accuracy: w && w.branches ? w.accuracy ?? null : null,
    CPI: w?.CPI ?? null,
    cycles: w?.totalCycles ?? null,
    metrics: w ?? {},
  }
}

export const predictorsText = (list) =>
  list.length === 0 ? '—' : list.length === 1 ? predictorLabel(list[0]) : `${list.length} predictors`

/** Rows for the side-by-side comparison (value getters return numbers or null). */
export const METRIC_ROWS = [
  { label: 'Accuracy %', get: (e, s) => s.accuracy, better: 'high' },
  { label: 'Branches', get: (e, s) => s.metrics.branches ?? null },
  { label: 'Mispredictions', get: (e, s) => s.metrics.mispredictions ?? null, better: 'low' },
  { label: 'Total cycles', get: (e, s) => s.cycles, better: 'low' },
  { label: 'CPI', get: (e, s) => s.CPI, better: 'low' },
  { label: 'IPC', get: (e, s) => s.metrics.IPC ?? null, better: 'high' },
  { label: 'Stall cycles', get: (e, s) => s.metrics.stallCycles ?? null, better: 'low' },
  { label: 'Flushed instructions', get: (e, s) => s.metrics.flushedInstructions ?? null, better: 'low' },
  { label: 'Retired instructions', get: (e, s) => s.metrics.retiredInstructions ?? null },
  { label: 'Instructions executed', get: (e, s) => s.metrics.instructions ?? null },
]

export const CONFIG_ROWS = [
  { key: 'predictor', label: 'Pipeline predictor', fmt: (v) => predictorLabel(v) },
  { key: 'predictors', label: 'Trace / compare predictors', fmt: (v) => (Array.isArray(v) ? v.map(predictorLabel).join(', ') : '—') },
  { key: 'tableSize', label: 'Table size' },
  { key: 'counterBits', label: 'Counter bits' },
  { key: 'historyBits', label: 'History bits' },
  { key: 'initialState', label: 'Initial state' },
  { key: 'forwarding', label: 'Forwarding', fmt: (v) => (v === undefined ? '—' : v ? 'On' : 'Off') },
  { key: 'branchResolution', label: 'Branch resolution' },
]

/** Every program-level validity check an imported entry must pass (same as importEntries). */
export const isValidEntry = (e) => e && typeof e === 'object' && typeof e.source === 'string' && e.mode && e.config
