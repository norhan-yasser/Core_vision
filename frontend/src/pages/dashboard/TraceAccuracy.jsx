import { Trophy } from 'lucide-react'
import { predictorLabel, PREDICTOR_COLORS } from '../../lib/predictors.js'
import { num } from '../../lib/format.js'

/** Accuracy of every predictor replayed in trace mode, in the server's ranking order. */
export default function TraceAccuracy({ runResult }) {
  const results = runResult?.results ?? []
  const branches = runResult?.trace?.length ?? 0
  const order = runResult?.ranking?.length ? runResult.ranking : results.map((r) => r.predictor)
  const rows = order.map((p) => results.find((r) => r.predictor === p)).filter(Boolean)
  if (!rows.length) return <p className="text-sm text-fog">No predictor results.</p>
  if (!branches) return <p className="text-sm text-fog">The program executed no branches, so accuracy is not defined.</p>
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.predictor} className="grid grid-cols-[7.5rem_minmax(0,1fr)_3.5rem] items-center gap-3 text-xs">
          <span className="flex items-center gap-2 truncate text-mint">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: PREDICTOR_COLORS[r.predictor] }} aria-hidden />
            {predictorLabel(r.predictor)}
            {r.predictor === runResult.winner && <Trophy className="size-3.5 shrink-0 text-sage" aria-label="best accuracy" />}
          </span>
          <span className="h-2 overflow-hidden rounded-full bg-pine" title={`${r.correct} correct · ${r.incorrect} incorrect`}>
            <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, r.accuracy))}%`, background: PREDICTOR_COLORS[r.predictor] }} />
          </span>
          <span className="text-right font-mono text-mint tabular">{num(r.accuracy, 1)}%</span>
        </li>
      ))}
    </ul>
  )
}
