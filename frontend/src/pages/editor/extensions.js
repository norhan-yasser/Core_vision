// CodeMirror extensions that connect the editor to simulation data:
// stage badges per line, linked-view line highlight, hover → instruction index, compile-error diagnostics.
import { StateField, StateEffect, Compartment } from '@codemirror/state'
import { EditorView, Decoration, gutter, GutterMarker } from '@codemirror/view'
import { STAGES } from '../../lib/mips.js'

// ── stage badges (gutter) ──
/** value: Map<lineNumber, [{ stage, valid }]> */
export const setStageLines = StateEffect.define()

export const stageField = StateField.define({
  create: () => new Map(),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setStageLines)) return e.value
    return value
  },
})

class StageMarker extends GutterMarker {
  constructor(stages, spacer = false) {
    super()
    this.stages = stages
    this.spacer = spacer
    this.key = stages.map((s) => `${s.stage}${s.valid ? '' : '!'}`).join(' ')
  }
  eq(other) {
    return other.key === this.key && other.spacer === this.spacer
  }
  toDOM() {
    const wrap = document.createElement('span')
    wrap.className = this.spacer ? 'cv-stages cv-stage-spacer' : 'cv-stages'
    for (const s of this.stages) {
      const el = document.createElement('span')
      el.className = s.valid ? 'cv-stage' : 'cv-stage cv-stage-flushed'
      el.textContent = s.stage
      el.title = s.valid ? `In ${s.stage} this cycle` : `Flushed in ${s.stage} this cycle`
      wrap.appendChild(el)
    }
    return wrap
  }
}

const stageGutter = gutter({
  class: 'cv-stage-gutter',
  lineMarker(view, line) {
    const n = view.state.doc.lineAt(line.from).number
    const st = view.state.field(stageField).get(n)
    return st?.length ? new StageMarker(st) : null
  },
  lineMarkerChange: (update) => update.transactions.some((tr) => tr.effects.some((e) => e.is(setStageLines))),
  initialSpacer: () => new StageMarker([{ stage: 'MEM', valid: true }, { stage: 'WB', valid: true }], true),
})

/** The stage gutter is only shown while a pipeline result exists. */
export const stageCompartment = new Compartment()
export const stageGutterOn = (on) => stageCompartment.reconfigure(on ? stageGutter : [])

/** Build the line → stages map for a snapshot. */
export function stagesByLine(snapshot, instructions) {
  const map = new Map()
  if (!snapshot?.stages || !instructions?.length) return map
  const byIndex = new Map(instructions.map((i) => [i.index, i]))
  for (const stage of STAGES) {
    const st = snapshot.stages[stage]
    if (!st) continue
    const line = byIndex.get(st.index)?.line
    if (line == null) continue
    const list = map.get(line) ?? []
    list.push({ stage, valid: st.valid !== false })
    map.set(line, list)
  }
  return map
}

// ── linked-view highlight (line decoration) ──
export const setHighlightLine = StateEffect.define()

export const highlightField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (!e.is(setHighlightLine)) continue
      const n = e.value
      if (n == null || n < 1 || n > tr.state.doc.lines) deco = Decoration.none
      else deco = Decoration.set([Decoration.line({ class: 'cv-hl-line' }).range(tr.state.doc.line(n).from)])
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

/** Hovering a source line → callback with the line number (null when leaving the editor). */
export function lineHover(onLine) {
  return EditorView.domEventHandlers({
    mousemove(event, view) {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      onLine(pos == null ? null : view.state.doc.lineAt(pos).number)
    },
    mouseleave() {
      onLine(null)
    },
  })
}

// ── compile errors → diagnostics ──
export function diagnosticsFor(state, errors) {
  const out = []
  for (const err of errors ?? []) {
    if (!Number.isFinite(err?.line) || err.line < 1 || err.line > state.doc.lines) continue
    const line = state.doc.line(err.line)
    const lead = line.text.length - line.text.trimStart().length
    out.push({ from: line.from + Math.min(lead, line.length), to: line.to, severity: 'error', message: err.message ?? 'Error' })
  }
  return out
}

/** Move the cursor to a line and scroll it into the middle of the editor. */
export function jumpToLine(view, n) {
  if (!view || !Number.isFinite(n)) return
  const doc = view.state.doc
  const line = doc.line(Math.max(1, Math.min(n, doc.lines)))
  const lead = line.text.length - line.text.trimStart().length
  view.dispatch({ selection: { anchor: line.from + lead }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) })
  view.focus()
}
