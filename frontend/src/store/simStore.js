/**
 * Global simulation state (frontend prompt §5).
 *
 * The server returns ALL snapshots / steps at once. Play, Pause, Step, Back, Reset and Speed are
 * 100% client-side: they only move `currentCycle` (pipeline mode) or `currentStep` (trace mode).
 *
 * Derived values (current snapshot, totals, …) live in ./selectors.js — they are never stored.
 */
import { create } from 'zustand'
import * as api from '../api/client.js'
import { toast } from './toastStore.js'
import { useHistory } from './historyStore.js'
import { PREDICTORS } from '../lib/predictors.js'

export const DEFAULT_CONFIG = {
  predictor: 'twoBit',
  predictors: [...PREDICTORS],
  tableSize: 16,
  counterBits: 2,
  historyBits: 4,
  initialState: 1,
  forwarding: true,
  branchResolution: 'EX',
}

export const SPEED_MIN = 100
export const SPEED_MAX = 1500
export const NO_ANIMATION_BELOW_MS = 150

const EMPTY_RESULTS = {
  runResult: null,
  pipelineResult: null,
  compareResult: null,
  currentCycle: 0,
  currentStep: 0,
  currentBranch: 0,
}

let timer = null
const stopTimer = () => {
  if (timer) clearInterval(timer)
  timer = null
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const indexKey = (mode) => (mode === 'pipeline' ? 'currentCycle' : 'currentStep')
const lengthFor = (s, mode = s.mode) =>
  mode === 'pipeline' ? s.pipelineResult?.snapshots?.length ?? 0 : s.runResult?.execution?.steps?.length ?? 0

/** The config fields the API expects (prompt §9 request bodies). */
const apiConfig = (c) => ({
  tableSize: c.tableSize,
  counterBits: c.counterBits,
  historyBits: c.historyBits,
  initialState: c.initialState,
  forwarding: c.forwarding,
  branchResolution: c.branchResolution,
})

const normalize = (src = '') =>
  src
    .split('\n')
    .map((l) => l.replace(/#.*/, '').trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('\n')

let lastMockNotice = null

export const useSim = create((set, get) => ({
  // ── state ──
  source: '',
  samples: [],
  status: 'idle', // idle | compiled | running | paused | finished | error
  mode: 'pipeline', // 'trace' | 'pipeline' — which result the transport controls drive
  busy: null, // 'compile' | 'run' | 'pipeline' | 'compare' | null
  compileResult: null,
  compiledSource: null,
  errors: [], // [{ line, message }]
  lastError: null, // { code, message }
  ...EMPTY_RESULTS,
  speed: 500,
  config: { ...DEFAULT_CONFIG },
  highlightIndex: null,

  // ── source & samples ──
  setSource: (source) => {
    const s = get()
    if (source === s.source) return
    stopTimer()
    const stale = s.compileResult || s.runResult || s.pipelineResult || s.compareResult
    // Error marks belong to the old text (their line numbers no longer apply) → clear them.
    set({
      source,
      ...(stale ? { ...EMPTY_RESULTS, compileResult: null, compiledSource: null } : {}),
      errors: [],
      status: 'idle',
    })
  },

  loadSamples: async () => {
    if (get().samples.length) return
    try {
      const list = await api.samples()
      set({ samples: Array.isArray(list) ? list : [] })
      if (!get().source && list?.length) {
        const first = list.find((x) => x.id === 'nested-loop') ?? list[0]
        get().setSource(first.source)
      }
    } catch (e) {
      toast.error(`Could not load samples: ${e.message}`)
    }
  },

  loadSample: (id) => {
    const sample = get().samples.find((x) => x.id === id)
    if (sample) get().setSource(sample.source)
  },

  // ── API actions ──
  compile: async ({ quiet = false } = {}) => {
    const source = get().source
    stopTimer()
    set({ busy: 'compile' })
    try {
      const res = await api.compile(source)
      set({ ...EMPTY_RESULTS, compileResult: res, compiledSource: source, errors: [], lastError: null, status: 'compiled', busy: null })
      if (!quiet) toast.success(`Compiled: ${res.stats?.instructions ?? res.instructions?.length ?? 0} instructions`)
      get()._mockNotice()
      return true
    } catch (e) {
      get()._fail(e)
      return false
    }
  },

  runTrace: async () => {
    stopTimer()
    if (!(await get()._ensureCompiled())) return false
    const { source, config } = get()
    set({ busy: 'run' })
    try {
      const res = await api.run({ source, predictors: config.predictors, config: apiConfig(config) })
      set({ runResult: res, mode: 'trace', currentStep: 0, currentBranch: 0, busy: null, errors: [], lastError: null, status: 'paused' })
      get()._save('trace')
      get()._mockNotice()
      get().play()
      return true
    } catch (e) {
      get()._fail(e)
      return false
    }
  },

  runPipeline: async () => {
    stopTimer()
    if (!(await get()._ensureCompiled())) return false
    const { source, config } = get()
    set({ busy: 'pipeline' })
    try {
      const res = await api.pipeline({ source, predictor: config.predictor, config: apiConfig(config), maxCycles: 10000 })
      set({ pipelineResult: res, mode: 'pipeline', currentCycle: 0, busy: null, errors: [], lastError: null, status: 'paused' })
      if (res.check && res.check.matchesReference === false) {
        toast.warning('Pipeline result does not match the reference execution (check.matchesReference = false).')
      }
      get()._save('pipeline')
      get()._mockNotice()
      get().play()
      return true
    } catch (e) {
      get()._fail(e)
      return false
    }
  },

  /** Compare page: accuracy (POST /api/run) + cycles (POST /api/pipeline/compare) for config.predictors. */
  comparePipeline: async () => {
    stopTimer()
    if (!(await get()._ensureCompiled())) return false
    const { source, config } = get()
    set({ busy: 'compare' })
    try {
      const body = { source, predictors: config.predictors, config: apiConfig(config) }
      const [runRes, cmpRes] = await Promise.all([api.run(body), api.comparePipeline(body)])
      // The transport keeps driving an existing pipeline result; otherwise it drives the new trace.
      const mode = get().mode === 'pipeline' && get().pipelineResult ? 'pipeline' : 'trace'
      set({
        runResult: runRes,
        compareResult: cmpRes,
        mode,
        currentStep: 0,
        currentBranch: 0,
        busy: null,
        errors: [],
        lastError: null,
        status: mode === 'trace' ? 'paused' : get().status,
      })
      get()._save('compare')
      get()._mockNotice()
      return true
    } catch (e) {
      get()._fail(e)
      return false
    }
  },

  // ── transport (client-side only) ──
  play: () => {
    const s = get()
    const len = lengthFor(s)
    if (!len) return
    stopTimer()
    const key = indexKey(s.mode)
    if (s[key] >= len - 1) set({ [key]: 0 })
    set({ status: 'running' })
    timer = setInterval(() => get()._tick(), get().speed)
  },

  pause: () => {
    stopTimer()
    if (get().status === 'running') set({ status: 'paused' })
  },

  togglePlay: () => (get().status === 'running' ? get().pause() : get().play()),

  back: () => get().seek(get()[indexKey(get().mode)] - 1),

  /** Pipeline mode: next cycle. Trace mode: next executed instruction. */
  stepCycle: () => get().seek(get()[indexKey(get().mode)] + 1),

  /** Pipeline mode: advance to the next snapshot with retired === 1. Trace mode: same as stepCycle. */
  stepInstruction: () => {
    const s = get()
    if (s.mode !== 'pipeline') return get().stepCycle()
    const snaps = s.pipelineResult?.snapshots ?? []
    let k = s.currentCycle + 1
    while (k < snaps.length && snaps[k].retired !== 1) k++
    get().seek(Math.min(k, snaps.length - 1))
  },

  reset: () => get().seek(0),

  /** Jump to an index of the active mode (pauses playback). */
  seek: (i) => {
    const s = get()
    const len = lengthFor(s)
    if (!len) return
    stopTimer()
    const v = clamp(i, 0, len - 1)
    set({ [indexKey(s.mode)]: v, status: v === len - 1 ? 'finished' : 'paused' })
  },

  setSpeed: (ms) => {
    set({ speed: clamp(Math.round(ms), SPEED_MIN, SPEED_MAX) })
    if (timer) {
      stopTimer()
      timer = setInterval(() => get()._tick(), get().speed)
    }
  },

  /** Switch which result the transport drives (pages call this through useModeForPage). */
  setMode: (mode) => {
    const s = get()
    if (mode === s.mode) return
    stopTimer()
    const len = lengthFor(s, mode)
    const idx = s[indexKey(mode)]
    set({ mode, status: len ? (idx >= len - 1 ? 'finished' : 'paused') : s.status === 'running' ? 'paused' : s.status })
  },

  // ── config ──
  /** Changing ANY config value resets results (prompt §5). */
  setConfig: (partial) => {
    const s = get()
    const next = { ...s.config, ...partial }
    const maxState = 2 ** next.counterBits - 1
    if (next.initialState > maxState) next.initialState = maxState
    if (!next.predictors?.length) next.predictors = [next.predictor]
    if (JSON.stringify(next) === JSON.stringify(s.config)) return
    stopTimer()
    const hadResults = s.runResult || s.pipelineResult || s.compareResult
    set({
      config: next,
      ...EMPTY_RESULTS,
      status: s.compileResult ? 'compiled' : s.status === 'error' ? 'error' : 'idle',
    })
    if (hadResults) toast.info('Configuration changed: results were cleared. Run again to see the effect.')
  },

  resetConfig: () => get().setConfig({ ...DEFAULT_CONFIG }),

  // ── linked views ──
  setHighlight: (index) => {
    if (get().highlightIndex !== index) set({ highlightIndex: index })
  },

  /** Predictor page (trace replay) — index into results[].perBranch. */
  setCurrentBranch: (i) => {
    const n = get().runResult?.trace?.length ?? 0
    set({ currentBranch: n ? clamp(i, 0, n - 1) : 0 })
  },

  // ── history ──
  loadHistoryEntry: async (entry) => {
    stopTimer()
    // Older entries can name predictors that no longer exist (e.g. tournament): drop them.
    const config = { ...DEFAULT_CONFIG, ...entry.config }
    if (!PREDICTORS.includes(config.predictor)) config.predictor = DEFAULT_CONFIG.predictor
    config.predictors = (config.predictors ?? []).filter((p) => PREDICTORS.includes(p))
    if (!config.predictors.length) config.predictors = [config.predictor]
    set({
      source: entry.source,
      config,
      ...EMPTY_RESULTS,
      compileResult: null,
      compiledSource: null,
      errors: [],
      status: 'idle',
    })
    if (entry.mode === 'trace') return get().runTrace()
    if (entry.mode === 'compare') return get().comparePipeline()
    return get().runPipeline()
  },

  // ── internals ──
  _tick: () => {
    const s = get()
    const len = lengthFor(s)
    const key = indexKey(s.mode)
    const next = s[key] + 1
    if (!len || next >= len - 1) {
      stopTimer()
      set({ [key]: clamp(next, 0, Math.max(0, len - 1)), status: 'finished' })
    } else set({ [key]: next })
  },

  _ensureCompiled: async () => {
    const s = get()
    if (s.compileResult && s.compiledSource === s.source) return true
    return get().compile({ quiet: true })
  },

  _fail: (err) => {
    const code = err?.code ?? 'INTERNAL_ERROR'
    const message = err?.message ?? 'Something went wrong.'
    const lineErrors =
      code === 'COMPILE_ERROR' || code === 'RUNTIME_ERROR'
        ? (err.details ?? []).filter((d) => d && Number.isFinite(d.line))
        : []
    stopTimer()
    set({
      busy: null,
      status: 'error',
      errors: lineErrors,
      lastError: { code, message },
      // The source no longer assembles: results computed from it are stale.
      ...(code === 'COMPILE_ERROR' ? { ...EMPTY_RESULTS, compileResult: null, compiledSource: null } : {}),
    })
    toast.error(message)
  },

  _sampleName: () => {
    const n = normalize(get().source)
    return get().samples.find((x) => normalize(x.source) === n)?.name ?? null
  },

  _save: (mode) => {
    const s = get()
    const base = { mode, source: s.source, sampleName: get()._sampleName(), config: { ...s.config } }
    let metrics = null
    if (mode === 'pipeline' && s.pipelineResult?.metrics) {
      metrics = { predictor: s.config.predictor, ...s.pipelineResult.metrics }
    } else if (mode === 'trace' && s.runResult) {
      metrics = {
        instructions: s.runResult.execution?.instructionsExecuted ?? null,
        branches: s.runResult.trace?.length ?? null,
        results: (s.runResult.results ?? []).map(({ predictor, accuracy, correct, incorrect }) => ({ predictor, accuracy, correct, incorrect })),
        winner: s.runResult.winner ?? null,
      }
    } else if (mode === 'compare' && s.compareResult) {
      metrics = {
        results: (s.compareResult.results ?? []).map((r) => ({
          predictor: r.predictor,
          ...r.metrics,
          accuracy: s.runResult?.results?.find((x) => x.predictor === r.predictor)?.accuracy ?? r.metrics?.accuracy ?? null,
        })),
        winner: s.compareResult.winner ?? null,
      }
    }
    if (metrics) useHistory.getState().add({ ...base, metrics })
  },

  /** Mock mode only: say once when the mock answers with data that does not match the request. */
  _mockNotice: () => {
    if (!api.USE_MOCK) return
    const s = get()
    const info = api.mockInfo(s.source)
    if (!info) return
    const notes = []
    if (!info.matched) notes.push(`your program is not one of the samples, so the mock answers with the "${info.scenarioName}" data`)
    const g = info.generatedWith ?? {}
    const diff = ['tableSize', 'counterBits', 'historyBits', 'initialState', 'forwarding'].filter((k) => g[k] !== undefined && g[k] !== s.config[k])
    if (diff.length) notes.push(`mock data uses the default config, so ${diff.join(', ')} changes are not simulated`)
    const key = notes.join('|') + '|' + normalize(s.source).length
    if (notes.length && key !== lastMockNotice) {
      lastMockNotice = key
      toast.warning(`Mock mode: ${notes.join('; ')}.`)
    }
  },
}))

