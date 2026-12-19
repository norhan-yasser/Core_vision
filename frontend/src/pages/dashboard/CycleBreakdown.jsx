import { useState } from 'react'
import { num, cx } from '../../lib/format.js'

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

export default function CycleBreakdown({ metrics }) {
  const [hover, setHover] = useState(null)
  const total = metrics?.totalCycles
  const useful = metrics?.retiredInstructions
  const stall = metrics?.stallCycles
  const flush = metrics?.flushedInstructions
  if (![total, useful, stall, flush].every(isNum) || total <= 0) {
    return <p className="text-sm text-fog">Cycle metrics are not available for this run.</p>
  }
  const fill = Math.max(0, total - useful - stall - flush)
  const share = (v) => (100 * v) / total
  const segments = [
    { key: 'useful', label: 'Useful', value: useful, cls: 'bg-sage' },
    { key: 'stall', label: 'Stall', value: stall, cls: 'bg-stall' },
    { key: 'flush', label: 'Flush', value: flush, cls: 'bg-wrong' },
    { key: 'fill', label: 'Fill / drain', value: fill, cls: 'bg-moss' },
  ]

  return (
    <div className="space-y-3">
      <p className="text-sm text-sage">
        <span className="font-mono text-mint">{useful}</span> of <span className="font-mono text-mint">{total}</span> cycles retired an instruction (
        <span className="font-mono text-mint">{num(share(useful), 0)}%</span>)
      </p>
      <div className="flex h-3 w-full gap-[2px]" onMouseLeave={() => setHover(null)} role="img" aria-label="Cycle breakdown">
        {segments
          .filter((s) => s.value > 0)
          .map((s) => (
            <div
              key={s.key}
              onMouseEnter={() => setHover(s.key)}
              className={cx('h-full min-w-[3px] rounded-[3px] transition-opacity duration-150', s.cls, hover && hover !== s.key && 'opacity-40')}
              style={{ width: `${share(s.value)}%` }}
            />
          ))}
      </div>
      <ul className="grid grid-cols-4 gap-x-4 text-xs">
        {segments.map((s) => (
          <li
            key={s.key}
            className={cx('flex min-w-0 items-center gap-1.5 transition-opacity duration-150', hover && hover !== s.key && 'opacity-50')}
            onMouseEnter={() => setHover(s.key)}
            onMouseLeave={() => setHover(null)}
          >
            <span className={cx('size-2.5 shrink-0 rounded-[3px]', s.cls)} aria-hidden />
            <span className="truncate text-sage">{s.label}</span>
            <span className="ml-auto font-mono text-mint tabular">
              {s.value} <span className="text-fog">{num(share(s.value), 0)}%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
