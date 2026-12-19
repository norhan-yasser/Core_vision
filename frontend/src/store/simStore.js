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
import { PREDICTORS, initialStateBits } from '../lib/predictors.js'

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

const NO_FAILURES = { trace: null, pipeline: null, compare: null }

const EMPTY_RESULTS = {
  failures: NO_FAILURES,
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

export const useSim = create((set, get) => ({
  // ── state ──
  source: '',
  samples: [],
  status: 'idle', // idle | compiled | running | paused | finished | error
  mode: 'pipeline', // 'trace' | 'pipeline' — which result the transport controls drive
  busy: null, // 'compile' | 'run' | null
  pageMode: null,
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
  compile: async ({ quiet = false, busy = 'compile' } = {}) => {
    const source = get().source
    stopTimer()
    set({ busy })
    try {
      const res = await api.compile(source)
      set({ ...EMPTY_RESULTS, compileResult: res, compiledSource: source, errors: [], lastError: null, status: 'compiled', busy: null })
      if (!quiet) toast.success(`Compiled: ${res.stats?.instructions ?? res.instructions?.length ?? 0} instructions`)
      return true
    } catch (e) {
      get()._fail(e)
      return false
    }
  },

  runAll: async () => {
    if (get().busy) return false
    stopTimer()
    if (!(await get().compile({ quiet: true, busy: 'run' }))) return false
    const { source, config } = get()
    const body = { source, predictors: config.predictors, config: apiConfig(config) }
    set({ busy: 'run', failures: { ...NO_FAILURES }, errors: [], lastError: null })

    const activate = (mode) => {
      set({ mode, status: 'paused' })
      get().play()
    }
    const fail = (key, e) => {
      const failure = { code: e?.code ?? 'INTERNAL_ERROR', message: e?.message ?? 'Something went wrong.' }
      const lines = failure.code === 'RUNTIME_ERROR' ? (e?.details ?? []).filter((d) => d && Number.isFinite(d.line)) : []
      set((st) => ({ failures: { ...st.failures, [key]: failure }, ...(lines.length ? { errors: lines } : {}) }))
    }
    let pipelineDone = false

    const trace = api
      .run(body)
      .then((res) => {
        set({ runResult: res, currentStep: 0, currentBranch: 0 })
        const page = get().pageMode
        if (page === 'trace' || (page !== 'pipeline' && pipelineDone && !get().pipelineResult)) activate('trace')
      })
      .catch((e) => fail('trace', e))

    const pipeline = api
      .pipeline({ source, predictor: config.predictor, config: apiConfig(config), maxCycles: 10000 })
      .then((res) => {
        pipelineDone = true
        set({ pipelineResult: res, currentCycle: 0 })
        if (res.check && res.check.matchesReference === false) toast.warning('Pipeline result does not match the reference execution.')
        if (get().pageMode !== 'trace') activate('pipeline')
      })
      .catch((e) => {
        pipelineDone = true
        fail('pipeline', e)
        if (get().pageMode !== 'pipeline' && get().runResult && get().mode !== 'trace') activate('trace')
      })

    const compare = api
      .comparePipeline(body)
      .then((res) => set({ compareResult: res }))
      .catch((e) => fail('compare', e))

    await Promise.all([trace, pipeline, compare])
    const failed = Object.values(get().failures).filter(Boolean)
    for (const message of new Set(failed.map((f) => f.message))) toast.error(message)
    const allFailed = failed.length === 3
    set((st) => ({
      busy: null,
      ...(allFailed ? { status: 'error', lastError: failed[0] } : st.status === 'compiled' ? { status: 'paused' } : {}),
    }))
    return !allFailed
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

  setPageMode: (pageMode) => set({ pageMode }),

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
    if (!next.predictors?.length) next.predictors = [next.predictor]
    const maxState = 2 ** initialStateBits(next) - 1
    if (next.initialState > maxState) next.initialState = maxState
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
}))

