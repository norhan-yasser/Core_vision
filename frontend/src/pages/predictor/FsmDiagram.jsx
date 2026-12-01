import { useId } from 'react'
import { counterLabel, isTakenState } from '../../lib/predictors.js'
import { cx } from '../../lib/format.js'

/**
 * Saturating-counter state machine: states 0 … 2^bits − 1 in a row.
 * T arrows go right (above), NT arrows go left (below), self-loops at both ends.
 *
 * current  → state after this step (filled accent)
 * previous → state before this step (dashed outline)
 * outcome  → actual direction of the branch; the edge previous → current is drawn once (keyed by stepKey)
 */
export default function FsmDiagram({ bits = 2, current = null, previous = null, outcome = null, stepKey }) {
  const uid = useId().replace(/:/g, '')
  const n = 2 ** bits
  const max = n - 1
  const r = n > 4 ? 21 : 27
  const gap = n > 4 ? 84 : n === 2 ? 170 : 132
  const padX = r + 60
  const W = padX * 2 + gap * (n - 1)
  const cy = 96
  const H = 196
  const x = (i) => padX + i * gap
  const k = 0.7 * r

  const arcT = (i) => `M ${x(i) + k} ${cy - k} Q ${(x(i) + x(i + 1)) / 2} ${cy - r - 44} ${x(i + 1) - k} ${cy - k}`
  const arcNT = (i) => `M ${x(i + 1) - k} ${cy + k} Q ${(x(i) + x(i + 1)) / 2} ${cy + r + 44} ${x(i) + k} ${cy + k}`
  const loopRight = () => {
    const c = x(max)
    return `M ${c + 0.87 * r} ${cy - 0.5 * r} C ${c + r + 46} ${cy - r - 14} ${c + r + 46} ${cy + r + 14} ${c + 0.87 * r} ${cy + 0.5 * r}`
  }
  const loopLeft = () => {
    const c = x(0)
    return `M ${c - 0.87 * r} ${cy + 0.5 * r} C ${c - r - 46} ${cy + r + 14} ${c - r - 46} ${cy - r - 14} ${c - 0.87 * r} ${cy - 0.5 * r}`
  }
  const labelYT = cy - 0.85 * r - 30
  const labelYNT = cy + 0.85 * r + 38

  // Which edge was just taken? Only if the data is consistent with a saturating counter step.
  let activeEdge = null
  if (previous !== null && current !== null && outcome !== null && outcome !== undefined) {
    const expected = outcome ? Math.min(previous + 1, max) : Math.max(previous - 1, 0)
    if (expected === current) {
      if (outcome) activeEdge = previous === max ? 'loopT' : `T${previous}`
      else activeEdge = previous === 0 ? 'loopNT' : `NT${previous - 1}`
    }
  }

  const edges = []
  for (let i = 0; i < n - 1; i++) {
    edges.push({ id: `T${i}`, d: arcT(i), dir: 'T', lx: (x(i) + x(i + 1)) / 2, ly: labelYT })
    edges.push({ id: `NT${i}`, d: arcNT(i), dir: 'NT', lx: (x(i) + x(i + 1)) / 2, ly: labelYNT })
  }
  edges.push({ id: 'loopT', d: loopRight(), dir: 'T', lx: x(max) + r + 40, ly: cy - r - 10 })
  edges.push({ id: 'loopNT', d: loopLeft(), dir: 'NT', lx: x(0) - r - 40, ly: cy - r - 10 })

  const half = n / 2
  const divX = (x(half - 1) + x(half)) / 2

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${n}-state counter state machine${current !== null ? `, current state ${counterLabel(current, bits)}` : ''}`}>
      <defs>
        {[
          ['t', 'fill-taken/70'],
          ['nt', 'fill-nottaken/70'],
          ['hl', 'fill-highlight'],
        ].map(([key, cls]) => (
          <marker key={key} id={`${uid}-${key}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className={cls} />
          </marker>
        ))}
      </defs>

      {/* predict NT | predict T divider */}
      <line x1={divX} x2={divX} y1={18} y2={H - 14} className="stroke-moss" strokeDasharray="4 4" />
      <text x={divX - 8} y={H - 6} textAnchor="end" className="fill-fog font-mono text-[10px]">
        predict NT
      </text>
      <text x={divX + 8} y={H - 6} className="fill-fog font-mono text-[10px]">
        predict T
      </text>

      {edges.map((e) => {
        const active = e.id === activeEdge
        return (
          <g key={e.id}>
            <path
              d={e.d}
              fill="none"
              strokeWidth={1.5}
              className={e.dir === 'T' ? 'stroke-taken/55' : 'stroke-nottaken/55'}
              markerEnd={`url(#${uid}-${e.dir === 'T' ? 't' : 'nt'})`}
            />
            <text x={e.lx} y={e.ly} textAnchor="middle" className={cx('font-mono text-[11px] font-semibold', active ? 'fill-mint' : 'fill-sage')}>
              {e.dir}
            </text>
          </g>
        )
      })}

      {/* the transition just taken, drawn once per step */}
      {activeEdge && (
        <path
          key={`${activeEdge}-${stepKey}`}
          d={edges.find((e) => e.id === activeEdge).d}
          pathLength={1}
          fill="none"
          strokeWidth={3}
          strokeLinecap="round"
          className="cv-draw stroke-highlight"
          markerEnd={`url(#${uid}-hl)`}
        />
      )}

      {Array.from({ length: n }, (_, v) => {
        const isCur = v === current
        const isPrev = v === previous && previous !== current
        const takenSide = isTakenState(v, bits)
        return (
          <g key={isCur ? `s${v}-${stepKey}` : `s${v}`} className={isCur ? 'cv-pop' : undefined}>
            <circle
              cx={x(v)}
              cy={cy}
              r={r}
              strokeWidth={isCur ? 0 : isPrev ? 2 : 1.5}
              strokeDasharray={isPrev ? '4 3' : undefined}
              className={cx(isCur ? 'fill-sage' : 'fill-pine', isPrev ? 'stroke-mint' : takenSide ? 'stroke-taken/60' : 'stroke-nottaken/60')}
            />
            <text x={x(v)} y={cy + 1} textAnchor="middle" dominantBaseline="middle" className={cx('font-mono font-semibold', n > 4 ? 'text-[10px]' : 'text-[12px]', isCur ? 'fill-night' : 'fill-mint')}>
              {counterLabel(v, bits)}
            </text>
            <text x={x(v)} y={cy + r + 13} textAnchor="middle" className="fill-fog font-mono text-[9px]">
              {v}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
