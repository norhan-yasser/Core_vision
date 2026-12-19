import { useMemo } from 'react'
import { num, cx } from '../../lib/format.js'

const byNullLast = (a, b, dir) => {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return dir * (a - b)
}

function rankPredictors(rows) {
  const byCycles = rows.some((r) => r.cycles !== null)
  const compare = (a, b) =>
    byCycles ? byNullLast(a.cycles, b.cycles, 1) || byNullLast(a.accuracy, b.accuracy, -1) : byNullLast(a.accuracy, b.accuracy, -1)
  const sorted = [...rows].sort(compare)
  let rank = 0
  const ranked = sorted.map((r, i) => {
    if (i === 0 || compare(sorted[i - 1], r) !== 0) rank = i + 1
    return { ...r, rank }
  })
  return { byCycles, ranked }
}

function Big({ label, value, unit }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wider text-fog">{label}</div>
      <div className={cx('font-mono text-lg font-semibold leading-6 tabular', value === '—' ? 'text-fog' : 'text-mint')}>
        {value}
        {value !== '—' && unit && <span className="text-sm text-fog">{unit}</span>}
      </div>
    </div>
  )
}

export default function BestPredictor({ rows }) {
  const { ranked } = useMemo(() => rankPredictors(rows), [rows])
  const winners = ranked.filter((r) => r.rank === 1)
  const top = winners[0]

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 text-lg font-semibold">
          {winners.length > 1 && <span className="text-fog">Tie: </span>}
          {winners.map((w, i) => (
            <span key={w.predictor}>
              {i > 0 && <span className="text-fog">{i === winners.length - 1 ? ' and ' : ', '}</span>}
              <span style={{ color: w.color ?? 'var(--color-accent)' }}>{w.label}</span>
            </span>
          ))}
        </div>
        <div className="flex gap-6">
          <Big label="Cycles" value={num(top.cycles, 0)} />
          <Big label="CPI" value={num(top.CPI)} />
          <Big label="Accuracy" value={top.accuracy === null ? '—' : num(top.accuracy, 1)} unit="%" />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-deep text-left text-[11px] text-fog">
            <tr>
              <th scope="col" className="w-7 py-1 font-medium">#</th>
              <th scope="col" className="py-1 font-medium">Predictor</th>
              <th scope="col" className="w-[38%] py-1 font-medium">Accuracy</th>
              <th scope="col" className="w-16 py-1 text-right font-medium">Cycles</th>
              <th scope="col" className="w-12 py-1 pr-2 text-right font-medium">CPI</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((r) => {
              const win = r.rank === 1
              return (
                <tr key={r.predictor} className={cx(win && 'bg-accent/10')}>
                  <td className={cx('rounded-l-md py-[3px] pl-1.5 font-mono tabular', win ? 'font-semibold text-mint' : 'text-fog')}>{r.rank}</td>
                  <td className="py-[3px]">
                    <span className={cx('flex min-w-0 items-center gap-2', win ? 'font-semibold text-mint' : 'text-sage')}>
                      <span className="size-2 shrink-0 rounded-full" style={{ background: r.color ?? 'var(--color-accent)' }} aria-hidden />
                      <span className="truncate">{r.label}</span>
                    </span>
                  </td>
                  <td className="py-[3px]">
                    {r.accuracy === null ? (
                      <span className="text-fog">—</span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-pine" aria-hidden>
                          <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, r.accuracy))}%`, background: r.color ?? 'var(--color-accent)' }} />
                        </span>
                        <span className="w-12 text-right font-mono text-mint tabular">{num(r.accuracy, 1)}%</span>
                      </span>
                    )}
                  </td>
                  <td className="py-[3px] text-right font-mono text-mint tabular">{num(r.cycles, 0)}</td>
                  <td className="rounded-r-md py-[3px] pr-2 text-right font-mono text-mint tabular">{num(r.CPI)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
