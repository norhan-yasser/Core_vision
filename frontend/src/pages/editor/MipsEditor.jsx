import { useEffect, useMemo, useRef, useState } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { setDiagnostics, lintGutter } from '@codemirror/lint'
import { useSim } from '../../store/simStore.js'
import { useUI } from '../../store/uiStore.js'
import { selectInstructions, selectSnapshot } from '../../store/selectors.js'
import { mipsLanguage, editorThemes } from './mipsLanguage.js'
import {
  stageField,
  stageCompartment,
  stageGutterOn,
  setStageLines,
  stagesByLine,
  highlightField,
  setHighlightLine,
  lineHover,
  diagnosticsFor,
} from './extensions.js'

// Stable props: @uiw/react-codemirror reconfigures the whole editor whenever one of these changes identity.
const BASIC_SETUP = {
  lineNumbers: true,
  foldGutter: false,
  highlightActiveLine: true,
  highlightActiveLineGutter: true,
  autocompletion: false,
  bracketMatching: true,
  closeBrackets: false,
  highlightSelectionMatches: false,
  searchKeymap: true,
  indentOnInput: false,
}
const STYLE = { height: '100%' }

/** Line → first instruction index, read at event time by the hover handler. */
let lineToIndex = new Map()

const EXTENSIONS = [
  mipsLanguage,
  lintGutter(),
  stageField,
  stageCompartment.of([]),
  highlightField,
  lineHover((line) => {
    const idx = line == null ? null : lineToIndex.get(line) ?? null
    useSim.getState().setHighlight(idx)
  }),
]

/**
 * CodeMirror 6 MIPS editor bound to the store.
 * Shows compile errors (red underline + gutter dot), the stage each line's instruction is in NOW
 * (pipeline results), and highlights the line of store.highlightIndex (linked views).
 */
export default function MipsEditor({ onView }) {
  const source = useSim((s) => s.source)
  const setSource = useSim((s) => s.setSource)
  const errors = useSim((s) => s.errors)
  const instructions = useSim(selectInstructions)
  const hasPipeline = useSim((s) => Boolean(s.pipelineResult))
  const snapshot = useSim(selectSnapshot)
  const highlightIndex = useSim((s) => s.highlightIndex)
  const theme = useUI((u) => u.theme)
  const [view, setView] = useState(null)
  const onViewRef = useRef(onView)
  useEffect(() => {
    onViewRef.current = onView
  }, [onView])

  const onCreate = useMemo(
    () => (v) => {
      setView(v)
      onViewRef.current?.(v)
    },
    [],
  )

  // instruction index ↔ source line
  const indexToLine = useMemo(() => new Map((instructions ?? []).map((i) => [i.index, i.line])), [instructions])
  useEffect(() => {
    const m = new Map()
    for (const i of instructions ?? []) if (i.line != null && !m.has(i.line)) m.set(i.line, i.index)
    lineToIndex = m
  }, [instructions])

  // compile errors → diagnostics (recomputed from line numbers whenever errors or text change)
  useEffect(() => {
    if (!view) return
    view.dispatch(setDiagnostics(view.state, diagnosticsFor(view.state, errors)))
  }, [view, errors, source])

  // stage badges for the current cycle
  const lineStages = useMemo(() => (hasPipeline ? stagesByLine(snapshot, instructions) : new Map()), [hasPipeline, snapshot, instructions])
  useEffect(() => {
    if (!view) return
    view.dispatch({ effects: [stageGutterOn(hasPipeline), setStageLines.of(lineStages)] })
  }, [view, hasPipeline, lineStages])

  // linked-view highlight
  useEffect(() => {
    if (!view) return
    const line = highlightIndex == null ? null : indexToLine.get(highlightIndex) ?? null
    view.dispatch({ effects: setHighlightLine.of(line) })
  }, [view, highlightIndex, indexToLine, source])

  return (
    <CodeMirror
      value={source}
      onChange={setSource}
      extensions={EXTENSIONS}
      theme={editorThemes[theme]}
      basicSetup={BASIC_SETUP}
      height="100%"
      style={STYLE}
      className="h-full"
      onCreateEditor={onCreate}
      placeholder="# Write MIPS assembly here, or pick a sample above"
      aria-label="MIPS source code"
    />
  )
}
