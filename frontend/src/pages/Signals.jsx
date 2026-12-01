import { useState } from 'react'
import { ToggleRight, Info, X } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { selectSnapshot, useModeForPage } from '../store/selectors.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import Button from '../components/Button.jsx'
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
  if (cell.kind === 'na') return <td className="px-2 py-1.5" aria-label="not applicable" />
  if (cell.kind === 'missing')
    return (
      <td className="px-2 py-1.5 text-center font-mono text-fog" title="Not provided by the engine">
        —
      </td>
    )
  if (cell.kind === 'empty')
    return (
      <td className="px-2 py-1.5 text-center font-mono text-moss" title="No instruction in this stage">
        ·
      </td>
    )
  const v = cell.value
  const dc = isDontCare(v)
  const active = !dc && String(v) !== String(defaultOf(sig))
  return (
    <td className="px-1.5 py-1">
      <span
        className={cx(
          'flex h-7 items-center justify-center gap-1 rounded-md font-mono text-xs ring-1 ring-inset transition-colors duration-200',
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

function SignalDetail({ sig, snap, onClose }) {
  return (
    <Panel
      title={sig.name}
      subtitle={`Used in ${sig.usedIn}`}
      icon={Info}
      actions={<Button variant="ghost" size="sm" iconOnly icon={X} onClick={onClose} tooltip="Close" />}
      className="animate-fade-in"
    >
      <div className="space-y-3 text-sm">
        <p className="text-mint">{sig.meaning}</p>
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-sage">When is it 1?</h3>
          <p className="mt-1 text-xs leading-relaxed text-sage">{sig.whenOne}</p>
        </div>
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-sage">Now (cycle {snap.cycle})</h3>
          <dl className="mt-1.5 grid grid-cols-4 gap-1.5">
            {SIGNAL_COLUMNS.map((stage) => {
              const c = cellValue(sig, stage, snap)
              const text = c.kind === 'value' ? String(c.value) + (c.extra != null ? ` (${c.extra})` : '') : c.kind === 'empty' ? '·' : c.kind === 'na' ? 'n/a' : '—'
              return (
                <div key={stage} className={cx('rounded-lg bg-night px-2 py-1.5 text-center ring-1 ring-inset', stage === sig.usedIn ? 'ring-sage/60' : 'ring-moss/60')}>
                  <dt className="font-mono text-[10px] text-fog">{stage}</dt>
                  <dd className="font-mono text-sm text-mint">{text}</dd>
                </div>
              )
            })}
          </dl>
          <p className="mt-2 text-[11px] text-fog">
            Signals are generated in ID and travel with the instruction through the pipeline registers; the outlined stage is where this one is used.
          </p>
        </div>
      </div>
    </Panel>
  )
}

export default function Signals() {
  useModeForPage('pipeline')
  const result = useSim((s) => s.pipelineResult)
  const snap = useSim(selectSnapshot)
  const [selected, setSelected] = useState(null)

  if (!result?.snapshots?.length || !snap) {
    return (
      <>
        <PageHeader title="Control signals" description="Control signals of the instruction in each stage, cycle by cycle." />
        <NeedsPipeline what="the control signals" />
      </>
    )
  }

  const available = Boolean(snap.controlSignals)
  const sig = SIGNALS.find((x) => x.name === selected)

  return (
    <>
      <PageHeader
        title="Control signals"
        description="Each column is a pipeline stage with the instruction in it now. Faded cells are signals carried along; full-strength cells are where the signal is used. Click a signal name for its meaning."
        actions={
          <span className="rounded-lg bg-deep px-3 py-1.5 font-mono text-xs text-sage ring-1 ring-inset ring-moss">
            Cycle <span className="text-mint">{snap.cycle}</span> / {result.snapshots.length}
          </span>
        }
      />
      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel title="Signals by stage" icon={ToggleRight} flush>
          <div className="border-b border-moss/50 px-4 py-2">
            <Legend items={LEGEND} />
          </div>
          {!available && (
            <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg bg-stall/10 px-3 py-2 text-xs text-stall ring-1 ring-inset ring-stall/40">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                Control signals not available yet: this snapshot has no <code className="font-mono">controlSignals</code> field. ForwardA/B, Stall and Flush below still come from the
                snapshot's own fields.
              </span>
            </div>
          )}
          <div className="overflow-x-auto p-3">
            <table className="w-full min-w-[40rem] border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th scope="col" className="w-32 border-b border-moss/60 px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-fog">
                    Signal
                  </th>
                  {SIGNAL_COLUMNS.map((stage) => {
                    const st = snap.stages?.[stage]
                    return (
                      <th key={stage} scope="col" className="border-b border-moss/60 px-2 py-2 text-left align-bottom font-normal">
                        <div className="font-mono text-xs font-bold text-sage">{stage}</div>
                        <div
                          title={st?.text}
                          className={cx(
                            'max-w-44 truncate font-mono text-[11px]',
                            !st ? 'italic text-fog' : st.valid === false ? 'text-wrong line-through' : 'text-mint',
                          )}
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
                  <tr key={s.name} className={cx(selected === s.name && 'bg-pine/70', i === 9 && '[&>*]:border-t [&>*]:border-moss/60')}>
                    <th scope="row" className="px-1 py-1 text-left">
                      <button
                        type="button"
                        onClick={() => setSelected(selected === s.name ? null : s.name)}
                        aria-pressed={selected === s.name}
                        className={cx(
                          'w-full rounded-md px-2 py-1 text-left font-mono text-xs transition-colors',
                          selected === s.name ? 'bg-moss text-mint' : 'text-sage hover:bg-pine hover:text-mint',
                        )}
                      >
                        {s.name}
                      </button>
                    </th>
                    {SIGNAL_COLUMNS.map((stage) => (
                      <Cell key={stage} sig={s} cell={cellValue(s, stage, snap)} used={stage === s.usedIn} />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <div className="content-start">
          {sig ? (
            <SignalDetail sig={sig} snap={snap} onClose={() => setSelected(null)} />
          ) : (
            <Panel title="Signal details" icon={Info}>
              <p className="text-xs text-fog">Click a signal name to see what it does, when it is 1, and its value in each stage right now.</p>
            </Panel>
          )}
        </div>
      </div>
    </>
  )
}
