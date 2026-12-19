import { useMemo, useState } from 'react'
import { num, cx } from '../../lib/format.js'
import { classifyCycles } from './cycleBreakdown.js'

export default function CycleBreakdown({ snapshots }) {
  const [hover, setHover] = useState(null)
  const c = useMemo(() => classifyCycles(snapshots), [snapshots])
  const total = c.total
  const useful = c.useful
  if (!total) return <p className="text-sm text-fog">Cycle metrics are not available for this run.</p>
  const share = (v) => (100 * v) / total
  const segments = [
    { key: 'useful', label: 'Useful', value: c.useful, cls: 'bg-sage' },
    { key: 'fill', label: 'Fill', value: c.fill, cls: 'bg-moss' },
    { key: 'stall', label: 'Stall', value: c.stall, cls: 'bg-stall' },
    { key: 'mispredict', label: 'Misprediction', value: c.mispredict, cls: 'bg-wrong' },
    ...(c.drain > 0 ? [{ key: 'drain', label: 'Drain', value: c.drain, cls: 'bg-fog' }] : []),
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
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {segments.map((s) => (
          <li
            key={s.key}
            className={cx('flex items-center gap-1.5 transition-opacity duration-150', hover && hover !== s.key && 'opacity-50')}
            onMouseEnter={() => setHover(s.key)}
            onMouseLeave={() => setHover(null)}
          >
            <span className={cx('size-2.5 shrink-0 rounded-[3px]', s.cls)} aria-hidden />
            <span className="text-sage">{s.label}</span>
            <span className="font-mono text-mint tabular">
              {s.value} <span className="text-fog">{num(share(s.value), 0)}%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
