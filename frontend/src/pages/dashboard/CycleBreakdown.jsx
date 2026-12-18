import { useState } from 'react'
import { num, cx } from '../../lib/format.js'

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * "Where did the cycles go?" — one horizontal stacked bar over totalCycles:
 * useful (retired) · stall · flush (wrong-path) · pipeline fill / drain (the remainder).
 */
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
  const segments = [
    { key: 'useful', label: 'Useful (instruction retired)', value: useful, cls: 'bg-sage' },
    { key: 'stall', label: 'Stall', value: stall, cls: 'bg-stall' },
    { key: 'flush', label: 'Flush (wrong-path slots)', value: flush, cls: 'bg-wrong' },
    { key: 'fill', label: 'Pipeline fill / drain', value: fill, cls: 'bg-moss' },
  ]
  const share = (v) => (100 * v) / total
  let offset = 0
  const placed = segments.map((s) => {
    const left = offset
    offset += share(s.value)
    return { ...s, left, width: share(s.value) }
  })
  const active = placed.find((s) => s.key === hover)

  return (
    <div>
      <p className="mb-3 text-sm text-sage">
        <span className="font-mono text-mint">{useful}</span> of <span className="font-mono text-mint">{total}</span> cycles retired an
        instruction ({num(share(useful), 0)}%).
      </p>
      <div className="relative pt-9">
        {active && (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-moss bg-night px-2 py-1 text-xs text-mint shadow-pop"
            style={{ left: `${Math.min(92, Math.max(8, active.left + active.width / 2))}%` }}
          >
            {active.label}: <span className="font-mono">{active.value}</span> <span className="text-fog">({num(active.width, 1)}%)</span>
          </div>
        )}
        <div className="flex h-5 w-full gap-[2px]" onMouseLeave={() => setHover(null)} role="img" aria-label="Cycle breakdown">
          {placed
            .filter((s) => s.value > 0)
            .map((s) => (
              <div
                key={s.key}
                onMouseEnter={() => setHover(s.key)}
                className={cx('h-full min-w-[3px] rounded-[4px] transition-opacity duration-150', s.cls, hover && hover !== s.key && 'opacity-50')}
                style={{ width: `${s.width}%` }}
              />
            ))}
        </div>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-xs lg:grid-cols-4">
        {placed.map((s) => (
          <li key={s.key} className="flex items-start gap-2" onMouseEnter={() => setHover(s.key)} onMouseLeave={() => setHover(null)}>
            <span className={cx('mt-0.5 size-3 shrink-0 rounded-[3px]', s.cls)} aria-hidden />
            <span>
              <span className="block text-sage">{s.label}</span>
              <span className="font-mono text-mint tabular">
                {s.value} <span className="text-fog">· {num(s.width, 1)}%</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
