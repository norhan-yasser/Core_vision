import { useMemo } from 'react'
import { Rows3 } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { selectSnapshot, useModeForPage } from '../store/selectors.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import FitPage from '../components/FitPage.jsx'
import { predictorLabel } from '../lib/predictors.js'
import { buildDiagram } from './pipeline/buildDiagram.js'
import NeedsPipeline from './pipeline/NeedsPipeline.jsx'
import MetricsStrip from './pipeline/MetricsStrip.jsx'
import PipelineDiagram from './pipeline/PipelineDiagram.jsx'

export default function Pipeline() {
  useModeForPage('pipeline')
  const result = useSim((s) => s.pipelineResult)
  const currentCycle = useSim((s) => s.currentCycle)
  const predictor = useSim((s) => s.config.predictor)
  const snapshot = useSim(selectSnapshot)

  const snapshots = result?.snapshots
  const instructions = result?.program?.instructions
  const diagram = useMemo(() => buildDiagram(snapshots ?? [], instructions ?? []), [snapshots, instructions])

  if (!result || !snapshots?.length) {
    return (
      <>
        <PageHeader title="Pipeline" description="The 5-stage pipeline (IF, ID, EX, MEM, WB), cycle by cycle." />
        <NeedsPipeline what="the pipeline" />
      </>
    )
  }

  const predictorType = snapshot?.predictorState?.type ?? predictor

  return (
    <FitPage>
      <PageHeader
        title="Pipeline"
        description="One instruction enters per cycle. Hover a row to trace one instruction, click a cycle number to jump."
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
        actions={<Legend items={['stall', 'flush', 'fwd', 'correct', 'wrong', 'current', 'bubble']} />}
        className="min-h-0 flex-1"
        bodyClassName="flex min-h-0 flex-col p-3"
      >
        <PipelineDiagram diagram={diagram} snapshots={snapshots} currentCycle={currentCycle} />
      </Panel>
    </FitPage>
  )
}
