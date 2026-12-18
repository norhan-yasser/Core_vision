import { useMemo } from 'react'
import { useUI } from '../store/uiStore.js'

const MONO = 'JetBrains Mono Variable, monospace'

function readColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim()
}

function buildChartTheme() {
  const chart = {
    grid: readColor('pine'),
    axis: readColor('fog'),
    text: readColor('sage'),
    textStrong: readColor('mint'),
    surface: readColor('deep'),
    border: readColor('moss'),
    background: readColor('night'),
    stall: readColor('stall'),
    wrong: readColor('wrong'),
    cursor: `color-mix(in srgb, ${readColor('accent')} 8%, transparent)`,
  }
  const axisProps = {
    stroke: chart.grid,
    tick: { fill: chart.axis, fontSize: 11, fontFamily: MONO },
    tickLine: false,
    axisLine: { stroke: chart.grid },
  }
  const gridProps = { stroke: chart.grid, strokeDasharray: '3 3', vertical: false }
  const tooltipProps = {
    cursor: { fill: chart.cursor, stroke: chart.border },
    contentStyle: {
      background: chart.background,
      border: `1px solid ${chart.border}`,
      borderRadius: 8,
      color: chart.textStrong,
      fontSize: 12,
      boxShadow: '0 8px 24px rgb(0 0 0 / 0.25)',
    },
    labelStyle: { color: chart.text, marginBottom: 4 },
    itemStyle: { color: chart.textStrong, padding: 0 },
  }
  return { chart, axisProps, gridProps, tooltipProps }
}

export function useChartTheme() {
  const theme = useUI((u) => u.theme)
  return useMemo(() => {
    void theme
    return buildChartTheme()
  }, [theme])
}
