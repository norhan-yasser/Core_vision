import { useMemo } from 'react'
import { Cpu, Activity } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { selectSnapshot, useModeForPage } from '../store/selectors.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import Badge, { TNBadge, ResultBadge } from '../components/Badge.jsx'
import { hex, word } from '../lib/format.js'
import { byIndex } from './pipeline/events.js'
import NeedsPipeline from './pipeline/NeedsPipeline.jsx'
import WhyPanel from './pipeline/WhyPanel.jsx'
import DatapathSvg from './datapath/DatapathSvg.jsx'
import { datapathState } from './datapath/datapathState.js'

const LEGEND = [
  { label: 'Active path', swatch: 'bg-sage' },
  { label: 'Idle', swatch: 'bg-moss' },
  'fwd',
  'stall',
  { label: 'Flush / mispredict', swatch: 'bg-wrong' },
  'read',
  'write',
  'changed',
]

const SRC = { EX_MEM: 'EX/MEM', MEM_WB: 'MEM/WB' }

/** Plain facts about this cycle, each read straight from a snapshot field. */
function CycleFacts({ snapshot, s }) {
  const st = snapshot.stages ?? {}
  const facts = []
  if (st.IF && st.IF.valid !== false) {
    facts.push(
      <li key="if" className="flex flex-wrap items-center gap-1.5">
        <Badge tone="muted">IF</Badge> fetching <code className="font-mono text-mint">{st.IF.text}</code>
        {st.IF.prediction && (
          <>
            , predicted <TNBadge taken={Boolean(st.IF.prediction.taken)} long />
          </>
        )}
      </li>,
    )
  }
  if (s.stall) {
    facts.push(
      <li key="stall" className="flex flex-wrap items-center gap-1.5">
        <Badge tone="stall">STALL</Badge>
        {st.ID ? <code className="font-mono text-mint">{st.ID.text}</code> : 'the instruction in ID'} waits in ID: PC and IF/ID hold, a bubble goes to EX next cycle.
      </li>,
    )
  }
  if (s.flush) {
    const idx = s.flush.flushedIndexes ?? []
    facts.push(
      <li key="flush" className="flex flex-wrap items-center gap-1.5">
        <Badge tone="wrong">FLUSH</Badge>
        {idx.length ? `${idx.length} wrong-path instruction${idx.length > 1 ? 's' : ''} (#${idx.join(', #')}) removed from IF/ID.` : 'no wrong-path instruction had been fetched.'}
      </li>,
    )
  }
  ;['A', 'B'].forEach((k) => {
    const v = k === 'A' ? s.fwdA : s.fwdB
    if (v)
      facts.push(
        <li key={`f${k}`} className="flex flex-wrap items-center gap-1.5">
          <Badge tone="fwd">Forward{k}</Badge> ALU input {k} takes the result waiting in {SRC[v] ?? v} instead of the register file value.
        </li>,
      )
  })
  if (s.resolved) {
    facts.push(
      <li key="br" className="flex flex-wrap items-center gap-1.5">
        <Badge tone="muted">EX</Badge> branch at <span className="font-mono text-mint">{hex(s.resolved.pc)}</span> resolved: actual
        <TNBadge taken={Boolean(s.resolved.actual)} long /> predicted <TNBadge taken={Boolean(s.resolved.predicted)} long />
        <ResultBadge correct={Boolean(s.resolved.correct)} />
        {!s.resolved.correct && <span>→ PC redirected to <span className="font-mono text-mint">{hex(snapshot.pc)}</span></span>}
      </li>,
    )
  }
  if (s.memAccess) {
    facts.push(
      <li key="mem" className="flex flex-wrap items-center gap-1.5">
        <Badge tone={s.memRead ? 'nottaken' : 'taken'}>{s.memAccess.type}</Badge>
        Mem[<span className="font-mono text-mint">{hex(s.memAccess.address)}</span>] {s.memRead ? '→' : '←'}{' '}
        <span className="font-mono text-mint">{word(s.memAccess.value)}</span>
      </li>,
    )
  }
  if (s.wbWrite) {
    facts.push(
      <li key="wb" className="flex flex-wrap items-center gap-1.5">
        <Badge tone="changed">WB</Badge>
        {s.written.map((r) => (
          <span key={r} className="font-mono text-mint">
            {r} = {word(snapshot.registers?.[r])}
          </span>
        ))}
      </li>,
    )
  }
  return (
    <Panel title="This cycle" subtitle={`Cycle ${snapshot.cycle} · next PC ${hex(snapshot.pc)}`} icon={Activity}>
      {facts.length ? (
        <ul className="space-y-2 text-xs text-sage">{facts}</ul>
      ) : (
        <p className="text-xs text-fog">No fetch, hazard, forwarding, branch, memory access or register write in this cycle.</p>
      )}
    </Panel>
  )
}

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
    <>
      <PageHeader
        title="Datapath"
        description="Lit wires are the ones the current cycle uses. Dashed violet wires are the forwarding paths; they light up only when a value is forwarded."
        actions={
          <span className="rounded-lg bg-deep px-3 py-1.5 font-mono text-xs text-sage ring-1 ring-inset ring-moss">
            Cycle <span className="text-mint">{snapshot.cycle}</span> / {result.snapshots.length}
          </span>
        }
      />
      <div className="space-y-4">
        <Panel title="Pipelined datapath" icon={Cpu} flush>
          <div className="border-b border-moss/50 px-4 py-2">
            <Legend items={LEGEND} />
          </div>
          <div className="overflow-x-auto p-3">
            <DatapathSvg snapshot={snapshot} s={s} />
          </div>
        </Panel>
        <div className="grid gap-4 xl:grid-cols-2">
          <CycleFacts snapshot={snapshot} s={s} />
          <WhyPanel snapshot={snapshot} />
        </div>
      </div>
    </>
  )
}
