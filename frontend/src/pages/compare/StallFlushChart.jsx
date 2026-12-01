import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { axisProps, gridProps, tooltipProps, chart } from '../../lib/chartTheme.js'
import { STALL_HEX, FLUSH_HEX, SURFACE_HEX } from './compareData.js'

/** Stacked bars: stall cycles (amber) + flushed instructions (red), fewest lost slots first. */
export default function StallFlushChart({ rows }) {
  const data = rows
    .filter((r) => r.stalls !== null || r.flushed !== null)
    .map((r) => ({ ...r, stalls: r.stalls ?? 0, flushed: r.flushed ?? 0 }))
    .sort((a, b) => a.stalls + a.flushed - (b.stalls + b.flushed))
  if (!data.length) return null
  return (
    <div style={{ height: data.length * 30 + 64 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 20, bottom: 0, left: 4 }} barCategoryGap={8}>
          <CartesianGrid {...gridProps} horizontal={false} vertical />
          <XAxis type="number" {...axisProps} allowDecimals={false} />
          <YAxis type="category" dataKey="label" {...axisProps} tick={{ ...axisProps.tick, fill: chart.text }} width={108} />
          <Tooltip {...tooltipProps} />
          <Legend
            verticalAlign="top"
            height={26}
            iconType="square"
            iconSize={10}
            formatter={(value) => <span style={{ color: chart.text, fontSize: 11 }}>{value}</span>}
          />
          <Bar dataKey="stalls" name="Stall cycles" stackId="lost" fill={STALL_HEX} stroke={SURFACE_HEX} strokeWidth={2} barSize={16} isAnimationActive={false} />
          <Bar
            dataKey="flushed"
            name="Flushed instructions"
            stackId="lost"
            fill={FLUSH_HEX}
            stroke={SURFACE_HEX}
            strokeWidth={2}
            radius={[0, 4, 4, 0]}
            barSize={16}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
