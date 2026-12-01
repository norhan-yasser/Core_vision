/**
 * Run history, persisted in localStorage (no database).
 * Entries hold source + config + metrics only — never snapshots (too big).
 *
 * Entry shape:
 * {
 *   id, date (ISO), source, sampleName | null, mode: 'trace' | 'pipeline' | 'compare', config,
 *   metrics: {
 *     // pipeline: predictor + every field of pipelineResult.metrics
 *     // trace:    { instructions, branches, results: [{ predictor, accuracy, correct, incorrect }], winner }
 *     // compare:  { results: [{ predictor, accuracy?, ...pipelineMetrics }], winner }
 *   }
 * }
 */
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

const MAX_ENTRIES = 200

const safeStorage = createJSONStorage(() => {
  try {
    const probe = '__cv_probe__'
    window.localStorage.setItem(probe, '1')
    window.localStorage.removeItem(probe)
    return window.localStorage
  } catch {
    const mem = new Map()
    return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) }
  }
})

const newId = () => (crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

export const useHistory = create(
  persist(
    (set, get) => ({
      entries: [],
      add: (entry) => {
        const full = { id: newId(), date: new Date().toISOString(), ...entry }
        set({ entries: [full, ...get().entries].slice(0, MAX_ENTRIES) })
        return full
      },
      remove: (id) => set({ entries: get().entries.filter((e) => e.id !== id) }),
      clear: () => set({ entries: [] }),
      /** Merge imported entries (dedupe by id). Returns the number added. */
      importEntries: (list) => {
        const valid = (Array.isArray(list) ? list : []).filter(
          (e) => e && typeof e === 'object' && typeof e.source === 'string' && e.mode && e.config,
        )
        const known = new Set(get().entries.map((e) => e.id))
        const fresh = valid.map((e) => ({ ...e, id: e.id ?? newId() })).filter((e) => !known.has(e.id))
        const merged = [...fresh, ...get().entries].sort((a, b) => String(b.date).localeCompare(String(a.date)))
        set({ entries: merged.slice(0, MAX_ENTRIES) })
        return fresh.length
      },
    }),
    { name: 'core-vision-history', version: 1, storage: safeStorage },
  ),
)
