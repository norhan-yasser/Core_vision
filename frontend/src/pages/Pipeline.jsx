import { useMemo } from 'react'
import { ListOrdered, Rows3 } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { selectSnapshot, useModeForPage, useStageMap } from '../store/selectors.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import ProgramListing from '../components/ProgramListing.jsx'
import { predictorLabel } from '../lib/predictors.js'
import { buildDiagram } from './pipeline/buildDiagram.js'
import { byIndex } from './pipeline/events.js'
import NeedsPipeline from './pipeline/NeedsPipeline.jsx'
import StageBoxes from './pipeline/StageBoxes.jsx'
import MetricsStrip from './pipeline/MetricsStrip.jsx'
import PipelineDiagram from './pipeline/PipelineDiagram.jsx'
import WhyPanel from './pipeline/WhyPanel.jsx'

export default function Pipeline() {
  useModeForPage('pipeline')
  const result = useSim((s) => s.pipelineResult)
  const currentCycle = useSim((s) => s.currentCycle)
  const predictor = useSim((s) => s.config.predictor)
  const snapshot = useSim(selectSnapshot)
  const stageMap = useStageMap()

  const snapshots = result?.snapshots
  const instructions = result?.program?.instructions
  const diagram = useMemo(() => buildDiagram(snapshots ?? [], instructions ?? []), [snapshots, instructions])
  const instrByIndex = useMemo(() => byIndex(instructions), [instructions])

  if (!result || !snapshots?.length) {
    return (
      <>
        <PageHeader title="Pipeline" description="The 5-stage pipeline (IF, ID, EX, MEM, WB), cycle by cycle." />
        <NeedsPipeline what="the pipeline" />
      </>
    )
  }

  const prevSnapshot = currentCycle > 0 ? snapshots[currentCycle - 1] : null
  const predictorType = snapshot?.predictorState?.type ?? predictor

  return (
    <>
      <PageHeader
        title="Pipeline"
        description="Five stages work in parallel; one instruction enters per cycle. Hover a row to trace one instruction, click a cycle number to jump."
        actions={
          <span className="rounded-lg bg-deep px-3 py-1.5 font-mono text-xs text-sage ring-1 ring-inset ring-moss">
            Cycle <span className="text-mint">{snapshot?.cycle ?? '—'}</span> / {snapshots.length} · {predictorLabel(predictorType)}
          </span>
        }
      />

      <div className="space-y-4">
        <StageBoxes snapshot={snapshot} prevSnapshot={prevSnapshot} instrByIndex={instrByIndex} />
        <MetricsStrip metrics={result.metrics} />

        <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Panel title="Pipeline diagram" subtitle="Rows = instructions in fetch order · columns = cycles" icon={Rows3} flush>
            <div className="border-b border-moss/50 px-4 py-2">
              <Legend items={['stall', 'flush', 'fwd', 'correct', 'wrong', 'current', 'bubble']} />
            </div>
            <div className="p-3">
              <PipelineDiagram diagram={diagram} snapshots={snapshots} currentCycle={currentCycle} />
            </div>
          </Panel>

          <div className="grid content-start gap-4 xl:grid-cols-2 2xl:grid-cols-1">
            <WhyPanel snapshot={snapshot} />
            <Panel title="Program" subtitle="Stage chips show where each instruction is now" icon={ListOrdered} bodyClassName="p-2">
              <ProgramListing instructions={instructions} stageMap={stageMap} />
            </Panel>
          </div>
        </div>
      </div>
    </>
  )
}
