import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, LabelList } from 'recharts'
import { useChartTheme } from '../../lib/chartTheme.js'

/**
 * Horizontal bars, one per predictor, sorted best first. Bar color = predictor identity color.
 * rows: buildRows() output; dataKey: numeric field; better: 'high' | 'low'.
 */
export default function RankedBarChart({ rows, dataKey, better = 'high', format = (v) => v, domain, name }) {
  const { axisProps, gridProps, tooltipProps, chart } = useChartTheme()
  const data = rows
    .filter((r) => r[dataKey] !== null && r[dataKey] !== undefined)
    .sort((a, b) => (better === 'high' ? b[dataKey] - a[dataKey] : a[dataKey] - b[dataKey]))
  if (!data.length) return null
  return (
    <div style={{ height: data.length * 30 + 36 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 44, bottom: 0, left: 4 }} barCategoryGap={8}>
          <CartesianGrid {...gridProps} horizontal={false} vertical />
          <XAxis type="number" {...axisProps} domain={domain ?? [0, 'auto']} tickFormatter={format} />
          <YAxis type="category" dataKey="label" {...axisProps} tick={{ ...axisProps.tick, fill: chart.text }} width={108} />
          <Tooltip {...tooltipProps} formatter={(v) => [format(v), name]} />
          <Bar dataKey={dataKey} name={name} radius={[0, 4, 4, 0]} barSize={14} isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.predictor} fill={d.color ?? chart.text} />
            ))}
            <LabelList dataKey={dataKey} position="right" formatter={format} fill={chart.textStrong} fontSize={11} fontFamily="JetBrains Mono Variable, monospace" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
