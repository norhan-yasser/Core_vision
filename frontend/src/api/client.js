/**
 * The single API client. Every server call in the app goes through these five functions.
 *
 *   VITE_USE_MOCK=true (dev default when unset) → answers come from src/mocks/*.json after a 300 ms delay (see ./mock.js)
 *   VITE_USE_MOCK=false → real fetch() calls to VITE_API_URL
 *
 * Switching between them needs no other code change.
 *
 * Every function resolves with the response body (the `ok: true` payload) or throws an ApiError
 * carrying the contract's { code, message, details } (frontend prompt §9 "Errors").
 */
import * as mock from './mock.js'
import { ApiError } from './errors.js'

export { ApiError }

export const USE_MOCK = (import.meta.env.VITE_USE_MOCK ?? (import.meta.env.DEV ? 'true' : 'false')) === 'true'
export const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')

async function request(method, path, body) {
  let res
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError({ code: 'NETWORK_ERROR', message: `Cannot reach the server at ${API_URL || 'this origin'}.` })
  }
  let json
  try {
    json = await res.json()
  } catch {
    throw new ApiError({ code: 'INTERNAL_ERROR', message: `The server sent an unreadable response (HTTP ${res.status}).` })
  }
  if (json && json.ok === false) throw new ApiError(json.error)
  if (!res.ok) throw new ApiError({ code: 'INTERNAL_ERROR', message: `HTTP ${res.status}` })
  return json
}

const real = {
  samples: () => request('GET', '/api/samples'),
  compile: (source) => request('POST', '/api/compile', { source }),
  run: ({ source, predictors, config }) => request('POST', '/api/run', { source, predictors, config }),
  pipeline: ({ source, predictor, config, maxCycles = 10000 }) =>
    request('POST', '/api/pipeline', { source, predictor, config, maxCycles }),
  comparePipeline: ({ source, predictors, config }) =>
    request('POST', '/api/pipeline/compare', { source, predictors, config }),
}

const impl = USE_MOCK ? mock : real

/** GET /api/samples → [{ id, name, description, source }] */
export const samples = () => impl.samples()
/** POST /api/compile → { ok, instructions, symbols, data, stats } */
export const compile = (source) => impl.compile(source)
/** POST /api/run (trace mode) → { ok, program, execution, trace, results, ranking, winner } */
export const run = (args) => impl.run(args)
/** POST /api/pipeline → { ok, program, snapshots, metrics, final, check } */
export const pipeline = (args) => impl.pipeline(args)
/** POST /api/pipeline/compare → { ok, results: [{ predictor, metrics }], winner } */
export const comparePipeline = (args) => impl.comparePipeline(args)

/** Mock-only helpers (no-ops against the real server). */
export const mockInfo = USE_MOCK ? mock.info : () => null
export const setMockFlag = USE_MOCK ? mock.setFlag : () => {}
export const getMockFlags = USE_MOCK ? mock.getFlags : () => ({})
