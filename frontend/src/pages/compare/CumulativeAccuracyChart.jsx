import { useMemo } from 'react'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { useChartTheme } from '../../lib/chartTheme.js'
import { PREDICTOR_COLORS, predictorLabel } from '../../lib/predictors.js'

/** Running accuracy after each branch, one line per predictor (from perBranch[].correct). */
export default function CumulativeAccuracyChart({ runResult }) {
  const { axisProps, gridProps, tooltipProps, chart } = useChartTheme()
  const results = useMemo(() => runResult?.results ?? [], [runResult])
  const data = useMemo(() => {
    const n = runResult?.trace?.length ?? 0
    const ok = Object.fromEntries(results.map((r) => [r.predictor, 0]))
    return Array.from({ length: n }, (_, k) => {
      const point = { n: runResult.trace[k].n }
      for (const r of results) {
        const pb = r.perBranch?.[k]
        if (!pb) continue
        if (pb.correct) ok[r.predictor]++
        point[r.predictor] = Math.round((10000 * ok[r.predictor]) / (k + 1)) / 100
      }
      return point
    })
  }, [runResult, results])

  if (!data.length) return <p className="text-sm text-fog">This program has no branches.</p>
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 6, right: 16, bottom: 0, left: -8 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="n" {...axisProps} allowDecimals={false} />
          <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...axisProps} unit="%" />
          <Tooltip
            {...tooltipProps}
            labelFormatter={(n) => `After branch #${n}`}
            itemSorter={(item) => -item.value}
            formatter={(v, key) => [`${v}%`, predictorLabel(key)]}
          />
          <Legend
            verticalAlign="top"
            height={28}
            iconType="plainline"
            formatter={(key) => <span style={{ color: chart.text, fontSize: 11 }}>{predictorLabel(key)}</span>}
          />
          {results.map((r) => (
            <Line
              key={r.predictor}
              type="linear"
              dataKey={r.predictor}
              stroke={PREDICTOR_COLORS[r.predictor] ?? chart.text}
              strokeWidth={2}
              dot={{ r: 2.5, strokeWidth: 0, fill: PREDICTOR_COLORS[r.predictor] ?? chart.text }}
              activeDot={{ r: 4, strokeWidth: 2, stroke: chart.surface }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
