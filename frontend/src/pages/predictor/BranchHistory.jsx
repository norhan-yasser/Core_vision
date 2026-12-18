import { useMemo } from 'react'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { Check, X } from 'lucide-react'
import { useChartTheme } from '../../lib/chartTheme.js'
import { usePredictorColors, predictorLabel } from '../../lib/predictors.js'
import { cx, num } from '../../lib/format.js'

/**
 * ✓ / ✗ chip for every branch so far + cumulative accuracy line.
 * history: [{ n, correct, predicted, actual }]; onJump(i) makes chips clickable (trace replay).
 */
export default function BranchHistory({ history, predictor, onJump, currentPosition }) {
  const { axisProps, gridProps, tooltipProps, chart } = useChartTheme()
  const PREDICTOR_COLORS = usePredictorColors()
  const data = useMemo(() => {
    const out = []
    for (let k = 0, ok = 0; k < history.length; k++) {
      ok += history[k].correct ? 1 : 0
      out.push({ n: history[k].n ?? k + 1, acc: Math.round((10000 * ok) / (k + 1)) / 100 })
    }
    return out
  }, [history])

  if (!history.length) return <p className="text-sm text-fog">No branch has been resolved yet.</p>
  const color = PREDICTOR_COLORS[predictor] ?? chart.text

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5" role="list" aria-label="Branch outcomes so far">
        {history.map((h, k) => {
          const last = onJump ? k === currentPosition : k === history.length - 1
          const Chip = onJump ? 'button' : 'span'
          return (
            <Chip
              role="listitem"
              key={k}
              type={onJump ? 'button' : undefined}
              onClick={onJump ? () => onJump(k) : undefined}
              title={`Branch #${h.n ?? k + 1}: predicted ${h.predicted ? 'T' : 'NT'}, actual ${h.actual ? 'T' : 'NT'}`}
              className={cx(
                'inline-flex h-7 items-center gap-1 rounded-md px-1.5 font-mono text-[11px] font-semibold ring-1 ring-inset',
                h.correct ? 'bg-correct/15 text-correct ring-correct/40' : 'bg-wrong/15 text-wrong ring-wrong/40',
                last && 'outline-2 outline-offset-1 outline-highlight',
                onJump && 'cursor-pointer hover:brightness-125',
              )}
            >
              <span className="text-[10px] font-normal text-fog">{h.n ?? k + 1}</span>
              {h.correct ? <Check className="size-3" strokeWidth={3} aria-label="correct" /> : <X className="size-3" strokeWidth={3} aria-label="mispredicted" />}
            </Chip>
          )
        })}
      </div>

      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-sage">Cumulative accuracy · {predictorLabel(predictor)}</h3>
          <span className="font-mono text-xs text-mint">{num(data[data.length - 1]?.acc)}%</span>
        </div>
        <div className="h-36">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 6, right: 12, bottom: 0, left: -12 }}>
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="n" {...axisProps} allowDecimals={false} label={undefined} />
              <YAxis domain={[0, 100]} ticks={[0, 50, 100]} {...axisProps} unit="%" />
              <Tooltip {...tooltipProps} labelFormatter={(n) => `After branch #${n}`} formatter={(v) => [`${v}%`, 'Accuracy']} />
              <Line type="linear" dataKey="acc" stroke={color} strokeWidth={2} dot={data.length <= 20 ? { r: 3, fill: color, strokeWidth: 0 } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}
