import { Trophy } from 'lucide-react'
import Badge from '../../components/Badge.jsx'
import { num, cx } from '../../lib/format.js'

const COLS = [
  { key: 'accuracy', label: 'Accuracy', fmt: (v) => (v === null ? '—' : `${num(v)}%`) },
  { key: 'correct', label: 'Correct', fmt: (v) => num(v) },
  { key: 'incorrect', label: 'Wrong', fmt: (v) => num(v) },
  { key: 'mispredictions', label: 'Mispred. (pipe)', fmt: (v) => num(v) },
  { key: 'cycles', label: 'Cycles', fmt: (v) => num(v) },
  { key: 'CPI', label: 'CPI', fmt: (v) => num(v) },
  { key: 'IPC', label: 'IPC', fmt: (v) => num(v) },
  { key: 'stalls', label: 'Stall cyc.', fmt: (v) => num(v) },
  { key: 'flushed', label: 'Flushed', fmt: (v) => num(v) },
]

/** All numbers side by side; winner rows get a trophy badge. */
export default function CompareTable({ rows, cycleWinner, accuracyWinner }) {
  const sorted = [...rows].sort((a, b) =>
    a.cycles !== null && b.cycles !== null ? a.cycles - b.cycles : (b.accuracy ?? -1) - (a.accuracy ?? -1),
  )
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="border-b border-moss/60 text-left text-[11px] uppercase tracking-wider text-fog">
            <th className="py-2 pr-3 font-medium">Predictor</th>
            {COLS.map((c) => (
              <th key={c.key} className="px-2 py-2 text-right font-medium">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const winCycles = r.predictor === cycleWinner
            const winAcc = r.predictor === accuracyWinner
            return (
              <tr key={r.predictor} className={cx('border-b border-moss/30', (winCycles || winAcc) && 'bg-moss/30')}>
                <td className="py-2 pr-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: r.color ?? 'var(--color-accent)' }} aria-hidden />
                    <span className="text-mint">{r.label}</span>
                    {winCycles && (
                      <Badge tone="solid" mono={false}>
                        <Trophy className="size-3" aria-hidden /> Fewest cycles
                      </Badge>
                    )}
                    {winAcc && (
                      <Badge tone="accent" mono={false}>
                        <Trophy className="size-3" aria-hidden /> Best accuracy
                      </Badge>
                    )}
                  </div>
                </td>
                {COLS.map((c) => (
                  <td key={c.key} className={cx('px-2 py-2 text-right font-mono tabular', r[c.key] === null ? 'text-fog' : 'text-mint')}>
                    {c.fmt(r[c.key])}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
