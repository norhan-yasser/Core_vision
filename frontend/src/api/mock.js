/**
 * Mock server — answers the same five calls as the real API, from JSON files in src/mocks/.
 *
 * - The nested-loop program is the default scenario (src/mocks/*.json, cycles 1–9 of
 *   pipeline.json are the pipeline team's real output).
 * - When the editor source matches another sample, that sample's files in
 *   src/mocks/scenarios/<id>/ are used (lazy-loaded).
 * - The dev menu can force the COMPILE_ERROR mock (src/mocks/error.json).
 */
import samplesData from '../mocks/samples.json'
import compileMock from '../mocks/compile.json'
import runMock from '../mocks/run.json'
import pipelineMock from '../mocks/pipeline.json'
import compareMock from '../mocks/pipelineCompare.json'
import errorMock from '../mocks/error.json'
import meta from '../mocks/meta.json'
import { ApiError } from './errors.js'

const DELAY_MS = 300
const DEFAULT_SCENARIO = 'nested-loop'
const scenarioFiles = import.meta.glob('../mocks/scenarios/*/*.json', { import: 'default' })

const flags = { forceError: false }
export const setFlag = (key, value) => {
  flags[key] = value
}
export const getFlags = () => ({ ...flags })

const wait = () => new Promise((r) => setTimeout(r, DELAY_MS))

const normalize = (src = '') =>
  src
    .split('\n')
    .map((l) => l.replace(/#.*/, '').trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('\n')

function scenarioFor(source) {
  const n = normalize(source)
  const match = samplesData.find((s) => normalize(s.source) === n)
  return { id: match?.id ?? DEFAULT_SCENARIO, matched: Boolean(match), name: match?.name ?? null }
}

/** Describes what the mock will answer for this source (used for a one-line notice in the UI). */
export function info(source) {
  const sc = scenarioFor(source)
  const fallback = samplesData.find((s) => s.id === DEFAULT_SCENARIO)
  return {
    scenario: sc.id,
    matched: sc.matched,
    scenarioName: sc.name ?? fallback?.name,
    generatedWith: meta.generatedWith,
  }
}

async function load(scenario, name) {
  if (scenario === DEFAULT_SCENARIO) {
    const root = { compile: compileMock, run: runMock, 'pipeline.twoBit': pipelineMock, pipelineCompare: compareMock }
    if (root[name]) return root[name]
  }
  const loader = scenarioFiles[`../mocks/scenarios/${scenario}/${name}.json`]
  return loader ? loader() : null
}

function guard(source) {
  if (flags.forceError) throw new ApiError(errorMock.error)
  if (!source || !source.trim()) throw new ApiError({ code: 'EMPTY_SOURCE', message: 'The program is empty. Write some MIPS or pick a sample.' })
}

export async function samples() {
  await wait()
  return samplesData
}

export async function compile(source) {
  await wait()
  guard(source)
  return load(scenarioFor(source).id, 'compile')
}

export async function run({ source, predictors = [] }) {
  await wait()
  guard(source)
  if (!predictors.length) throw new ApiError({ code: 'INVALID_CONFIG', message: 'Select at least one predictor.' })
  const data = await load(scenarioFor(source).id, 'run')
  const results = predictors.map((p) => data.results.find((r) => r.predictor === p)).filter(Boolean)
  if (results.length !== predictors.length) {
    const unknown = predictors.find((p) => !data.results.some((r) => r.predictor === p))
    throw new ApiError({ code: 'UNKNOWN_PREDICTOR', message: `Unknown predictor "${unknown}".` })
  }
  const ranking = data.ranking.filter((p) => predictors.includes(p))
  return { ...data, results, ranking, winner: ranking[0] ?? null }
}

export async function pipeline({ source, predictor }) {
  await wait()
  guard(source)
  const data = await load(scenarioFor(source).id, `pipeline.${predictor}`)
  if (!data) throw new ApiError({ code: 'UNKNOWN_PREDICTOR', message: `No mock pipeline data for predictor "${predictor}".` })
  return data
}

export async function comparePipeline({ source, predictors = [] }) {
  await wait()
  guard(source)
  if (!predictors.length) throw new ApiError({ code: 'INVALID_CONFIG', message: 'Select at least one predictor.' })
  const data = await load(scenarioFor(source).id, 'pipelineCompare')
  const results = predictors.map((p) => data.results.find((r) => r.predictor === p)).filter(Boolean)
  const best = [...results].sort(
    (a, b) => a.metrics.totalCycles - b.metrics.totalCycles || a.metrics.mispredictions - b.metrics.mispredictions,
  )[0]
  return { ok: true, results, winner: best?.predictor ?? null }
}
