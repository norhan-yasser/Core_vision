// Shared Recharts styling so every chart reads as one system (recessive grid/axes, text in text inks).
export const chart = {
  grid: '#163832',
  axis: '#6E9884',
  text: '#8EB69B',
  textStrong: '#DAF1DE',
  surface: '#0B2B26',
  cursor: 'rgb(142 182 155 / 0.08)',
}

export const axisProps = {
  stroke: chart.grid,
  tick: { fill: chart.axis, fontSize: 11, fontFamily: 'JetBrains Mono Variable, monospace' },
  tickLine: false,
  axisLine: { stroke: chart.grid },
}

export const gridProps = { stroke: chart.grid, strokeDasharray: '3 3', vertical: false }

export const tooltipProps = {
  cursor: { fill: chart.cursor, stroke: '#235347' },
  contentStyle: {
    background: '#051F20',
    border: '1px solid #235347',
    borderRadius: 8,
    color: chart.textStrong,
    fontSize: 12,
    boxShadow: '0 8px 24px rgb(0 0 0 / 0.4)',
  },
  labelStyle: { color: chart.text, marginBottom: 4 },
  itemStyle: { color: chart.textStrong, padding: 0 },
}
