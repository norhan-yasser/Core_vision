// Predictor metadata: names, colors, which config fields apply, and how to label counter states.
// These describe the algorithms; actual predictor STATE always comes from the API data.

import { useUI } from '../store/uiStore.js'

export const PREDICTORS = ['alwaysTaken', 'alwaysNotTaken', 'btfnt', 'oneBit', 'twoBit', 'gshare', 'tournament']

export const PREDICTOR_LABELS = {
  alwaysTaken: 'Always taken',
  alwaysNotTaken: 'Always not taken',
  btfnt: 'BTFNT',
  oneBit: '1-bit',
  twoBit: '2-bit',
  gshare: 'GShare',
  tournament: 'Tournament',
}

export const predictorLabel = (p) => PREDICTOR_LABELS[p] ?? p ?? '—'

/**
 * Categorical identity color per predictor (fixed order, validated with the dataviz
 * validator against the #1C2541 surface: CVD ΔE ≥ 10.1, normal-vision ΔE ≥ 19.4, ≥ 3:1).
 * Color follows the predictor everywhere — never its rank.
 */
export const PREDICTOR_COLORS = {
  alwaysTaken: '#e76624',
  alwaysNotTaken: '#338ced',
  btfnt: '#00a888',
  oneBit: '#d28e05',
  twoBit: '#e24d8b',
  gshare: '#0aac23',
  tournament: '#9887ef',
}

export const PREDICTOR_COLORS_LIGHT = {
  alwaysTaken: '#D55817',
  alwaysNotTaken: '#1B7EEB',
  btfnt: '#009074',
  oneBit: '#AA7304',
  twoBit: '#E03F82',
  gshare: '#09931E',
  tournament: '#7F6AEB',
}

export function usePredictorColors() {
  return useUI((u) => (u.theme === 'light' ? PREDICTOR_COLORS_LIGHT : PREDICTOR_COLORS))
}

export const STATIC_PREDICTORS = ['alwaysTaken', 'alwaysNotTaken', 'btfnt']
export const TABLE_PREDICTORS = ['oneBit', 'twoBit', 'gshare', 'tournament']
export const COUNTER_PREDICTORS = ['gshare', 'tournament']
export const HISTORY_PREDICTORS = ['gshare', 'tournament']
export const INITIAL_STATE_PREDICTORS = ['twoBit', 'gshare']

export const isStatic = (p) => STATIC_PREDICTORS.includes(p)

export const STATIC_RULES = {
  alwaysTaken: 'Always predicts Taken. No table, no learning.',
  alwaysNotTaken: 'Always predicts Not taken. The pipeline keeps fetching PC + 4.',
  btfnt: 'Backward Taken, Forward Not taken: if the target address is lower than the branch PC (a loop), predict Taken; otherwise Not taken.',
}

export const PREDICTOR_DESCRIPTIONS = {
  alwaysTaken: STATIC_RULES.alwaysTaken,
  alwaysNotTaken: STATIC_RULES.alwaysNotTaken,
  btfnt: STATIC_RULES.btfnt,
  oneBit: 'One bit per table entry remembers the last outcome of the branch mapped there.',
  twoBit: 'A saturating counter per entry: it takes two wrong guesses in a row to flip the prediction.',
  gshare: 'Counters indexed by (PC >> 2) XOR global history, so the same branch can learn different patterns.',
  tournament: 'A local predictor and a global predictor compete; a selector table learns which one to trust per branch.',
}

export const counterBitsFor = (predictor, counterBits) => (predictor === 'oneBit' ? 1 : predictor === 'twoBit' ? 2 : counterBits)

const LABELS = { 1: ['NT', 'T'], 2: ['SNT', 'WNT', 'WT', 'ST'] }

/** Short label for a counter value: 2 bits → SNT/WNT/WT/ST, 1 bit → NT/T, else the number. */
export function counterLabel(value, bits = 2) {
  if (value === null || value === undefined) return '—'
  return LABELS[bits]?.[value] ?? String(value)
}

export const counterLongLabel = (value, bits = 2) => {
  const names = { SNT: 'Strongly not taken', WNT: 'Weakly not taken', WT: 'Weakly taken', ST: 'Strongly taken', NT: 'Not taken', T: 'Taken' }
  const short = counterLabel(value, bits)
  return names[short] ?? `${short} (${value >= 2 ** (bits - 1) ? 'Taken' : 'Not taken'} side)`
}

/** Counter value is on the "predict Taken" half. */
export const isTakenState = (value, bits = 2) => value >= 2 ** (bits - 1)

/** Options for the "Initial state" select, depending on counter bits. */
export function initialStateOptions(bits) {
  return Array.from({ length: 2 ** bits }, (_, v) => ({ value: v, label: `${v} ${counterLabel(v, bits)}`.trim() }))
}

/** Table index the hardware uses for a branch PC (the formula shown on the Predictor page). */
export function tableIndex(state, pc, size) {
  if (!state || pc === null || pc === undefined || !size) return null
  const base = pc >>> 2
  if (state.type === 'gshare') return ((base ^ (state.ghr ?? 0)) >>> 0) % size
  return base % size
}

export const TOURNAMENT_GLOBAL_BITS = 2
export const tournamentLocalBits = (counterBits) => counterBits + 1

export function tournamentIndexes(state, pc) {
  if (!state?.localTable || !state?.globalTable) return { history: null, local: null, global: null }
  const hasPc = pc !== null && pc !== undefined
  const history = hasPc && state.localHistory?.length ? (pc >>> 2) % state.localHistory.length : null
  const local = history !== null ? state.localHistory[history] % state.localTable.length : null
  const global = state.ghr !== undefined && state.ghr !== null ? state.ghr % state.globalTable.length : null
  return { history, local, global }
}

export function initialStateBits(config) {
  const inUse = new Set([config.predictor, ...(config.predictors ?? [])])
  const widths = []
  if (inUse.has('twoBit')) widths.push(2)
  if (inUse.has('gshare')) widths.push(config.counterBits)
  return widths.length ? Math.min(...widths) : 2
}
