import { num, pct, cx } from '../../lib/format.js'

/** Compact run metrics from pipelineResult.metrics ("—" when a field is missing). */
export default function MetricsStrip({ metrics, className }) {
  const m = metrics ?? {}
  const items = [
    { label: 'Total cycles', value: num(m.totalCycles) },
    { label: 'Retired', value: num(m.retiredInstructions) },
    { label: 'CPI', value: num(m.CPI) },
    { label: 'IPC', value: num(m.IPC) },
    { label: 'Stall cycles', value: num(m.stallCycles), dot: 'bg-stall' },
    { label: 'Flushed', value: num(m.flushedInstructions), dot: 'bg-wrong' },
    {
      label: 'Accuracy',
      value: m.branches ? pct(m.accuracy) : '—',
      sub: m.branches ? `${num(m.mispredictions)} / ${num(m.branches)} mispredicted` : 'no branches',
    },
  ]
  return (
    <dl className={cx('grid grid-cols-4 gap-px overflow-hidden rounded-xl border border-moss/60 bg-moss/40 xl:grid-cols-7', className)}>
      {items.map((it) => (
        <div key={it.label} className="bg-deep px-3 py-2">
          <dt className="flex items-center gap-1.5 text-[11px] text-fog">
            {it.dot && <span className={cx('size-1.5 rounded-full', it.dot)} aria-hidden />}
            {it.label}
          </dt>
          <dd className={cx('font-mono text-base font-semibold tabular', it.value === '—' ? 'text-fog' : 'text-mint')}>{it.value}</dd>
          {it.sub && <dd className="truncate text-[10px] text-fog">{it.sub}</dd>}
        </div>
      ))}
    </dl>
  )
}
