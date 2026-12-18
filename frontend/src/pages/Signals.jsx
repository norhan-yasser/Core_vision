import { useRef } from 'react'
import { ToggleRight, Info } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { selectSnapshot, useModeForPage } from '../store/selectors.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import Tooltip from '../components/Tooltip.jsx'
import FitPage from '../components/FitPage.jsx'
import { useFitZoom } from '../lib/useFitZoom.js'
import { cx } from '../lib/format.js'
import NeedsPipeline from './pipeline/NeedsPipeline.jsx'
import { SIGNALS, SIGNAL_COLUMNS, defaultOf, isDontCare } from './signals/signalInfo.js'

const LEGEND = [
  { label: '1 / active value', swatch: 'bg-accent/30 ring-1 ring-inset ring-accent' },
  { label: '0 / default', swatch: 'bg-pine ring-1 ring-inset ring-moss' },
  { label: "X (don't care)", swatch: 'bg-moss/50' },
  { label: 'No instruction / not applicable', swatch: 'ring-1 ring-inset ring-moss/60' },
]

/**
 * Value of one signal in one stage column, read from the snapshot.
 * kind: 'value' | 'na' (signal not meaningful in this column) | 'empty' (no instruction) | 'missing' (data absent)
 */
function cellValue(sig, stage, snap) {
  if (sig.source === 'forwarding') {
    if (stage !== 'EX') return { kind: 'na' }
    const v = snap.forwarding?.[sig.name === 'ForwardA' ? 'A' : 'B']
    return v === undefined ? { kind: 'missing' } : { kind: 'value', value: v }
  }
  if (sig.source === 'stall') {
    if (stage !== 'ID') return { kind: 'na' }
    return snap.stall === undefined ? { kind: 'missing' } : { kind: 'value', value: snap.stall ? 1 : 0 }
  }
  if (sig.source === 'flush') {
    if (stage !== 'ID') return { kind: 'na' }
    if (snap.flush === undefined) return { kind: 'missing' }
    return snap.flush ? { kind: 'value', value: 1, extra: snap.flush.flushedIndexes?.length ?? null } : { kind: 'value', value: 0 }
  }
  const cs = snap.controlSignals
  if (!cs) return { kind: 'missing' }
  const entry = cs[stage]
  if (!entry) return { kind: 'empty' }
  const v = entry[sig.name]
  return v === undefined ? { kind: 'missing' } : { kind: 'value', value: v }
}

function Cell({ sig, cell, used }) {
  if (cell.kind === 'na') return <td className="px-2 py-0.5" aria-label="not applicable" />
  if (cell.kind === 'missing')
    return (
      <td className="px-2 py-0.5 text-center font-mono text-fog" title="Not provided by the engine">
        —
      </td>
    )
  if (cell.kind === 'empty')
    return (
      <td className="px-2 py-0.5 text-center font-mono text-dim" title="No instruction in this stage">
        ·
      </td>
    )
  const v = cell.value
  const dc = isDontCare(v)
  const active = !dc && String(v) !== String(defaultOf(sig))
  return (
    <td className="px-1.5 py-0.5">
      <span
        className={cx(
          'flex h-6 items-center justify-center gap-1 rounded-md font-mono text-xs ring-1 ring-inset transition-colors duration-200',
          dc && 'bg-moss/50 text-fog ring-transparent',
          active && 'bg-accent/25 font-semibold text-mint ring-accent/50',
          !dc && !active && 'bg-pine/60 text-fog ring-moss/60',
          !used && 'opacity-60',
        )}
      >
        {String(v)}
        {cell.extra !== null && cell.extra !== undefined && <span className="text-[10px] font-normal text-sage">({cell.extra})</span>}
      </span>
    </td>
  )
}

function SignalName({ sig, up }) {
  const tip = (
    <span className="block space-y-1">
      <span className="block font-semibold text-mint">{sig.meaning}</span>
      <span className="block text-fog">{sig.whenOne}</span>
      <span className="block text-sage">Used in {sig.usedIn}</span>
    </span>
  )
  return (
    <Tooltip label={tip} side={up ? 'top' : 'bottom'} align="start" wrapperClassName="w-full">
      <span
        tabIndex={0}
        className="w-full cursor-help rounded-md px-2 py-0.5 text-left font-mono text-xs text-sage underline decoration-moss decoration-dotted underline-offset-4 outline-none hover:bg-pine hover:text-mint focus-visible:bg-pine focus-visible:text-mint"
      >
        {sig.name}
      </span>
    </Tooltip>
  )
}

export default function Signals() {
  useModeForPage('pipeline')
  const result = useSim((s) => s.pipelineResult)
  const snap = useSim(selectSnapshot)
  const boxRef = useRef(null)
  const contentRef = useRef(null)
  const zoom = useFitZoom(boxRef, contentRef)

  if (!result?.snapshots?.length || !snap) {
    return (
      <>
        <PageHeader title="Control signals" description="Control signals of the instruction in each stage, cycle by cycle." />
        <NeedsPipeline what="the control signals" />
      </>
    )
  }

  const available = Boolean(snap.controlSignals)

  return (
    <FitPage>
      <PageHeader
        title="Control signals"
        description="Each column is a stage and the instruction in it. Hover a signal name to see what it means."
        actions={
          <span className="rounded-lg bg-deep px-3 py-1.5 font-mono text-xs text-sage ring-1 ring-inset ring-moss">
            Cycle <span className="text-mint">{snap.cycle}</span> / {result.snapshots.length}
          </span>
        }
      />
      <Panel title="Signals by stage" icon={ToggleRight} actions={<Legend items={LEGEND} />} className="min-h-0 flex-1" bodyClassName="flex min-h-0 flex-col p-3">
        {!available && (
          <div className="mb-2 flex shrink-0 items-start gap-2 rounded-lg bg-stall/10 px-3 py-2 text-xs text-stall ring-1 ring-inset ring-stall/40">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              This snapshot has no <code className="font-mono">controlSignals</code> field. ForwardA/B, Stall and Flush still come from the snapshot's own fields.
            </span>
          </div>
        )}
        <div ref={boxRef} className="min-h-0 flex-1">
          <div ref={contentRef} style={{ zoom }}>
            <table className="w-full min-w-[40rem] border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th scope="col" className="w-36 border-b border-moss/60 px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-fog">
                    Signal
                  </th>
                  {SIGNAL_COLUMNS.map((stage) => {
                    const st = snap.stages?.[stage]
                    return (
                      <th key={stage} scope="col" className="border-b border-moss/60 px-2 py-1.5 text-left align-bottom font-normal">
                        <div className="font-mono text-xs font-bold text-sage">{stage}</div>
                        <div
                          title={st?.text}
                          className={cx('max-w-44 truncate font-mono text-[11px]', !st ? 'italic text-fog' : st.valid === false ? 'text-wrong line-through' : 'text-mint')}
                        >
                          {!st ? 'bubble' : st.text}
                          {st?.valid === false && <span className="sr-only"> (flushed)</span>}
                        </div>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {SIGNALS.map((s, i) => (
                  <tr key={s.name} className={cx(i === 9 && '[&>*]:border-t [&>*]:border-moss/60')}>
                    <th scope="row" className="px-1 py-0.5 text-left font-normal">
                      <SignalName sig={s} up={i >= SIGNALS.length / 2} />
                    </th>
                    {SIGNAL_COLUMNS.map((stage) => (
                      <Cell key={stage} sig={s} cell={cellValue(s, stage, snap)} used={stage === s.usedIn} />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Panel>
    </FitPage>
  )
}
