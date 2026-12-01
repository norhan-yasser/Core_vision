/**
 * Build the pipeline diagram (rows = dynamic fetches, columns = cycles) from snapshots.
 * Pure function — everything is derived from snapshot.stages / stall / forwarding / branchResolved.
 *
 * Row tracking between consecutive snapshots k-1 → k:
 *   WB ← MEM, MEM ← EX, EX ← ID, ID ← IF, IF = new fetch
 *   after a stall at k-1: IF and ID hold the same rows, EX receives a bubble.
 * Matching is checked by instruction index; if the data ever disagrees we start a new row
 * instead of guessing.
 */
import { STAGES } from '../../lib/mips.js'

const PREV = { WB: 'MEM', MEM: 'EX', EX: 'ID', ID: 'IF' }

/**
 * @returns {{
 *   rows: Array<{ id, index, text, pc, occurrence, firstCol, lastCol, prediction, actual, correct,
 *                 retiredCol, flushedCol, cells: Record<number, Cell> }>,
 *   rowsByCol: Array<Record<string, number>>,   // per column: stage → row id
 * }}
 * Cell = { stage, kind: 'normal'|'stall'|'flush'|'fwd', resolved: true|false|null, fwd: { A, B } | null, held: boolean }
 */
export function buildDiagram(snapshots = [], instructions = []) {
  const pcOf = new Map((instructions ?? []).map((i) => [i.index, i.pc]))
  const rows = []
  const rowsByCol = []
  const occurrences = {}
  let prev = {}
  let prevStall = false

  const newRow = (st, col) => {
    occurrences[st.index] = (occurrences[st.index] ?? 0) + 1
    const row = {
      id: rows.length,
      index: st.index,
      text: st.text,
      pc: pcOf.get(st.index) ?? null,
      occurrence: occurrences[st.index],
      firstCol: col,
      prediction: st.prediction ? Boolean(st.prediction.taken) : null,
      actual: null,
      correct: null,
      retiredCol: null,
      flushedCol: null,
      lastCol: col,
      cells: {},
    }
    rows.push(row)
    return row.id
  }

  snapshots.forEach((snap, col) => {
    const stages = snap?.stages ?? {}
    const cur = {}
    const used = new Set()
    const take = (id, st) => {
      if (id === undefined || id === null || used.has(id)) return null
      if (rows[id].index !== st.index) return null
      used.add(id)
      return id
    }

    // oldest first so a row can't be claimed twice
    for (const stage of ['WB', 'MEM', 'EX', 'ID', 'IF']) {
      const st = stages[stage]
      if (!st) continue
      let id = null
      let held = false
      if (prevStall && (stage === 'IF' || stage === 'ID')) {
        id = take(prev[stage], st)
        held = id !== null
      }
      if (id === null && PREV[stage]) id = take(prev[PREV[stage]], st)
      if (id === null && stage !== 'IF') {
        // data disagreed with the expected flow — fall back to any unclaimed row with this index
        for (const s of STAGES) {
          const cand = take(prev[s], st)
          if (cand !== null) {
            id = cand
            break
          }
        }
      }
      if (id === null) id = newRow(st, col)
      cur[stage] = id

      const row = rows[id]
      if (row.prediction === null && st.prediction) row.prediction = Boolean(st.prediction.taken)
      const cell = { stage, kind: 'normal', resolved: null, fwd: null, held }
      if (st.valid === false) {
        cell.kind = 'flush'
        row.flushedCol = col
      } else if (held) {
        cell.kind = 'stall'
      } else if (stage === 'EX') {
        const f = snap.forwarding ?? {}
        const A = f.A && f.A !== 'NONE' ? f.A : null
        const B = f.B && f.B !== 'NONE' ? f.B : null
        if (A || B) {
          cell.kind = 'fwd'
          cell.fwd = { A, B }
        }
        const br = snap.branchResolved
        if (br && (row.pc === null || br.pc === row.pc)) {
          cell.resolved = Boolean(br.correct)
          row.actual = Boolean(br.actual)
          row.correct = Boolean(br.correct)
          if (row.prediction === null && br.predicted !== undefined) row.prediction = Boolean(br.predicted)
        }
      } else if (stage === 'WB' && snap.retired === 1) {
        row.retiredCol = col
      }
      row.cells[col] = cell
      row.lastCol = col
    }
    rowsByCol.push(cur)
    prev = cur
    prevStall = Boolean(snap?.stall)
  })

  return { rows, rowsByCol }
}

/** Short operand description for a forwarding cell tooltip. */
export function describeForwarding(fwd) {
  if (!fwd) return null
  const src = (v) => (v === 'EX_MEM' ? 'EX/MEM' : 'MEM/WB')
  return [fwd.A && `A ⇠ ${src(fwd.A)}`, fwd.B && `B ⇠ ${src(fwd.B)}`].filter(Boolean).join(', ')
}
