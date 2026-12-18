import { useEffect, useMemo, useState } from 'react'
import { Rows3, Minus, Plus, Maximize2, Minimize2 } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { useUI, ZOOM_STEPS } from '../store/uiStore.js'
import { selectSnapshot, useModeForPage } from '../store/selectors.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import Button from '../components/Button.jsx'
import FitPage from '../components/FitPage.jsx'
import { predictorLabel } from '../lib/predictors.js'
import { cx } from '../lib/format.js'
import { buildDiagram } from './pipeline/buildDiagram.js'
import NeedsPipeline from './pipeline/NeedsPipeline.jsx'
import MetricsStrip from './pipeline/MetricsStrip.jsx'
import PipelineDiagram from './pipeline/PipelineDiagram.jsx'

function ZoomControls({ zoom, pref, setPref, focus, setFocus }) {
  const lower = [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.001)
  const higher = ZOOM_STEPS.find((z) => z > zoom + 0.001)
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="sm" iconOnly icon={Minus} tooltip="Zoom out" disabled={lower === undefined} onClick={() => setPref(lower)} />
      <span className="w-11 text-center font-mono text-xs text-mint tabular">{Math.round(zoom * 100)}%</span>
      <Button variant="ghost" size="sm" iconOnly icon={Plus} tooltip="Zoom in" disabled={higher === undefined} onClick={() => setPref(higher)} />
      <button
        type="button"
        onClick={() => setPref('fit')}
        aria-pressed={pref === 'fit'}
        className={cx(
          'h-7 rounded-md px-2 text-xs font-medium ring-1 ring-inset transition-colors',
          pref === 'fit' ? 'bg-accent/15 text-sage ring-accent/40' : 'text-fog ring-moss hover:bg-pine hover:text-mint',
        )}
      >
        Fit
      </button>
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon={focus ? Minimize2 : Maximize2}
        tooltip={focus ? 'Exit focus (Esc)' : 'Focus on the diagram'}
        tooltipAlign="end"
        onClick={() => setFocus(!focus)}
      />
    </div>
  )
}

export default function Pipeline() {
  useModeForPage('pipeline')
  const result = useSim((s) => s.pipelineResult)
  const currentCycle = useSim((s) => s.currentCycle)
  const predictor = useSim((s) => s.config.predictor)
  const snapshot = useSim(selectSnapshot)
  const zoomPref = useUI((u) => u.diagramZoom)
  const setZoomPref = useUI((u) => u.setDiagramZoom)
  const focus = useUI((u) => u.focusMode)
  const setFocus = useUI((u) => u.setFocusMode)
  const [fitZoom, setFitZoom] = useState(1)

  useEffect(() => () => setFocus(false), [setFocus])
  useEffect(() => {
    if (!focus) return
    const onKey = (e) => {
      if (e.key === 'Escape') setFocus(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focus, setFocus])

  const snapshots = result?.snapshots
  const instructions = result?.program?.instructions
  const diagram = useMemo(() => buildDiagram(snapshots ?? [], instructions ?? []), [snapshots, instructions])

  if (!result || !snapshots?.length) {
    return (
      <>
        <PageHeader title="Pipeline" />
        <NeedsPipeline what="the pipeline" />
      </>
    )
  }

  const predictorType = snapshot?.predictorState?.type ?? predictor

  return (
    <FitPage>
      <PageHeader
        title="Pipeline"
        actions={
          <span className="rounded-lg bg-deep px-3 py-1.5 font-mono text-xs text-sage ring-1 ring-inset ring-moss">
            Cycle <span className="text-mint">{snapshot?.cycle ?? '—'}</span> / {snapshots.length} · {predictorLabel(predictorType)}
          </span>
        }
      />
      <MetricsStrip metrics={result.metrics} className="mb-4 shrink-0" />
      <Panel
        title="Pipeline diagram"
        icon={Rows3}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
            <Legend items={['stall', 'flush', 'fwd', 'correct', 'wrong', 'current', 'bubble']} />
            <ZoomControls zoom={zoomPref === 'fit' ? fitZoom : zoomPref} pref={zoomPref} setPref={setZoomPref} focus={focus} setFocus={setFocus} />
          </div>
        }
        className="min-h-0 flex-1"
        bodyClassName="flex min-h-0 flex-col p-3"
      >
        <PipelineDiagram diagram={diagram} snapshots={snapshots} currentCycle={currentCycle} zoomPref={zoomPref} onFitZoom={setFitZoom} />
      </Panel>
    </FitPage>
  )
}
