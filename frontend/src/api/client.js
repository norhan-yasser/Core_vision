/**
 * The single API client. Every server call in the app goes through these five functions,
 * as fetch() calls to VITE_API_URL (http://localhost:3001 in dev when unset).
 *
 * Every function resolves with the response body (the `ok: true` payload) or throws an ApiError
 * carrying the contract's { code, message, details } (frontend prompt §9 "Errors").
 */
import { ApiError } from './errors.js'

export { ApiError }

export const API_URL = (import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:3001' : '')).replace(/\/+$/, '')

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

const impl = {
  samples: () => request('GET', '/api/samples'),
  compile: (source) => request('POST', '/api/compile', { source }),
  run: ({ source, predictors, config }) => request('POST', '/api/run', { source, predictors, config }),
  pipeline: ({ source, predictor, config, maxCycles = 10000 }) =>
    request('POST', '/api/pipeline', { source, predictor, config, maxCycles }),
  comparePipeline: ({ source, predictors, config }) =>
    request('POST', '/api/pipeline/compare', { source, predictors, config }),
}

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
