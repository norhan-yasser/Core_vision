import { num, pct, cx } from '../../lib/format.js'

function Metric({ label, value, dot, children }) {
  return (
    <div className="flex min-w-0 items-baseline gap-2 px-3 py-2">
      <dt className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-fog">
        {dot && <span className={cx('size-2 rounded-full', dot)} aria-hidden />}
        {label}
      </dt>
      <dd className={cx('font-mono text-sm font-semibold tabular', value === '—' ? 'text-fog' : 'text-mint')}>{value}</dd>
      {children}
    </div>
  )
}

export default function MetricsStrip({ metrics, className }) {
  const m = metrics ?? {}
  const hasBranches = Boolean(m.branches)
  const accuracy = hasBranches ? Math.max(0, Math.min(100, m.accuracy ?? 0)) : null
  return (
    <dl className={cx('flex flex-wrap items-center divide-x divide-moss/50 rounded-xl border border-moss/60 bg-deep shadow-panel', className)}>
      <Metric label="Cycles" value={num(m.totalCycles, 0)} />
      <Metric label="CPI" value={num(m.CPI)} />
      <Metric label="IPC" value={num(m.IPC)} />
      <Metric label="Retired" value={num(m.retiredInstructions, 0)} />
      <Metric label="Stalls" value={num(m.stallCycles, 0)} dot="bg-stall" />
      <Metric label="Flushed" value={num(m.flushedInstructions, 0)} dot="bg-wrong" />
      <Metric label="Accuracy" value={hasBranches ? pct(m.accuracy) : '—'}>
        {hasBranches ? (
          <dd className="flex items-center gap-2 self-center">
            <span className="h-1.5 w-20 overflow-hidden rounded-full bg-wrong/30" aria-hidden>
              <span className="block h-full rounded-full bg-correct" style={{ width: `${accuracy}%` }} />
            </span>
            <span className="whitespace-nowrap text-[11px] text-fog">
              {num(m.mispredictions, 0)} / {num(m.branches, 0)} missed
            </span>
          </dd>
        ) : (
          <dd className="text-[11px] text-fog">no branches</dd>
        )}
      </Metric>
    </dl>
  )
}
