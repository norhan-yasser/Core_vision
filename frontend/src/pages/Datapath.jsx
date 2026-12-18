import { useMemo } from 'react'
import { Cpu } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { selectSnapshot, useModeForPage } from '../store/selectors.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import FitPage from '../components/FitPage.jsx'
import { byIndex } from './pipeline/events.js'
import NeedsPipeline from './pipeline/NeedsPipeline.jsx'
import DatapathSvg from './datapath/DatapathSvg.jsx'
import { datapathState } from './datapath/datapathState.js'

const LEGEND = [
  { label: 'Active path', swatch: 'bg-sage' },
  { label: 'Idle', swatch: 'bg-wire' },
  'fwd',
  'stall',
  { label: 'Flush / mispredict', swatch: 'bg-wrong' },
  'read',
  'write',
  'changed',
]

export default function Datapath() {
  useModeForPage('pipeline')
  const result = useSim((s) => s.pipelineResult)
  const snapshot = useSim(selectSnapshot)
  const instructions = result?.program?.instructions
  const instrByIndex = useMemo(() => byIndex(instructions), [instructions])
  const s = useMemo(() => datapathState(snapshot, instrByIndex), [snapshot, instrByIndex])

  if (!result?.snapshots?.length || !snapshot) {
    return (
      <>
        <PageHeader title="Datapath" description="The pipelined MIPS datapath with the paths used in the current cycle lit." />
        <NeedsPipeline what="the datapath" />
      </>
    )
  }

  return (
    <FitPage>
      <PageHeader
        title="Datapath"
        description="Lit wires are the ones the current cycle uses. Dashed violet wires are the forwarding paths."
        actions={
          <span className="rounded-lg bg-deep px-3 py-1.5 font-mono text-xs text-sage ring-1 ring-inset ring-moss">
            Cycle <span className="text-mint">{snapshot.cycle}</span> / {result.snapshots.length}
          </span>
        }
      />
      <Panel title="Pipelined datapath" icon={Cpu} actions={<Legend items={LEGEND} />} className="min-h-0 flex-1" bodyClassName="flex min-h-0 p-3">
        <DatapathSvg snapshot={snapshot} s={s} className="h-full w-full" />
      </Panel>
    </FitPage>
  )
}
