import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSim } from '../../store/simStore.js'
import { ZOOM_STEPS } from '../../store/uiStore.js'
import StageCell from '../../components/StageCell.jsx'
import { TNBadge, ResultBadge } from '../../components/Badge.jsx'
import { hex, cx } from '../../lib/format.js'
import { describeForwarding } from './buildDiagram.js'

const LABEL_W = 'w-56 min-w-56 max-w-56'

function cellTitle(cell, cycleNo) {
  const parts = [`Cycle ${cycleNo}: ${cell.stage}`]
  if (cell.kind === 'flush') parts.push('flushed (wrong path)')
  if (cell.kind === 'stall') parts.push(`held in ${cell.stage} by a stall`)
  if (cell.fwd) parts.push(`forwarded ${describeForwarding(cell.fwd)}`)
  if (cell.resolved === true) parts.push('branch resolved: prediction correct')
  if (cell.resolved === false) parts.push('branch resolved: MISPREDICT')
  return parts.join(' · ')
}

const Row = memo(function Row({ row, upto, currentCol, highlighted, cycleNos, onEnter }) {
  const tds = []
  if (row.firstCol > 0) tds.push(<td key="pad" colSpan={row.firstCol} aria-hidden />)
  for (let c = row.firstCol; c <= upto; c++) {
    const cell = row.cells[c]
    tds.push(
      <td key={c} className="px-0.5 py-[3px] text-center">
        {cell && (
          <StageCell
            stage={cell.stage}
            kind={cell.kind}
            resolved={cell.resolved}
            current={c === currentCol}
            title={cellTitle(cell, cycleNos[c])}
            className={c === currentCol ? 'animate-fade-in' : undefined}
          />
        )}
      </td>,
    )
  }
  return (
    <tr data-row={row.id} onMouseEnter={(e) => onEnter(row, e.currentTarget)} className={cx('transition-colors duration-150', highlighted && 'bg-pine')}>
      <th
        scope="row"
        className={cx(
          LABEL_W,
          'sticky left-0 z-10 border-r border-moss/60 px-2 py-[3px] text-left font-mono text-[12px] font-normal',
          highlighted ? 'bg-pine' : 'bg-deep',
        )}
      >
        <span className="flex items-center gap-1.5">
          <span className="w-5 shrink-0 text-right text-fog">{row.index}</span>
          <span className={cx('min-w-0 flex-1 truncate', row.flushedCol !== null ? 'text-wrong/80 line-through' : 'text-mint')}>{row.text}</span>
          {row.occurrence > 1 && <span className="shrink-0 rounded bg-night px-1 text-[11px] text-sage">#{row.occurrence}</span>}
        </span>
      </th>
      {tds}
    </tr>
  )
})

function RowTooltip({ hover, cycleNos }) {
  if (!hover) return null
  const { row, left, top } = hover
  const resolved = row.correct !== null
  return (
    <div
      role="tooltip"
      style={{ left, top: Math.min(top, window.innerHeight - 190) }}
      className="pointer-events-none fixed z-50 w-72 animate-fade-in rounded-lg border border-moss bg-night p-3 text-xs shadow-overlay"
    >
      <div className="font-mono text-sm text-mint">{row.text}</div>
      <div className="mt-0.5 font-mono text-[11px] text-fog">
        {row.pc !== null ? hex(row.pc) : '—'} · instruction #{row.index} · fetch {row.occurrence} in cycle {cycleNos[row.firstCol]}
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
        {row.prediction !== null && (
          <>
            <dt className="text-fog">Prediction</dt>
            <dd>
              <TNBadge taken={row.prediction} long />
            </dd>
          </>
        )}
        {row.prediction !== null && (
          <>
            <dt className="text-fog">Actual</dt>
            <dd className="flex items-center gap-1.5">
              {resolved ? (
                <>
                  <TNBadge taken={row.actual} long /> <ResultBadge correct={row.correct} />
                </>
              ) : (
                <span className="text-fog">not resolved {row.flushedCol !== null ? '(flushed)' : 'yet'}</span>
              )}
            </dd>
          </>
        )}
        <dt className="text-fog">Outcome</dt>
        <dd className="text-mint">
          {row.retiredCol !== null ? (
            `retired in cycle ${cycleNos[row.retiredCol]}`
          ) : row.flushedCol !== null ? (
            <span className="text-wrong">flushed in cycle {cycleNos[row.flushedCol]}</span>
          ) : (
            <span className="text-sage">in flight</span>
          )}
        </dd>
      </dl>
    </div>
  )
}

export default function PipelineDiagram({ diagram, snapshots, currentCycle, zoomPref, onFitZoom }) {
  const highlightIndex = useSim((s) => s.highlightIndex)
  const setHighlight = useSim((s) => s.setHighlight)
  const seek = useSim((s) => s.seek)
  const [hover, setHover] = useState(null)
  const [fitZoom, setFitZoom] = useState(1)
  const boxRef = useRef(null)
  const wrapRef = useRef(null)
  const bandRef = useRef(null)
  const cornerRef = useRef(null)
  const theadRef = useRef(null)
  const tableRef = useRef(null)

  const cycleNos = useMemo(() => snapshots.map((s, k) => s?.cycle ?? k + 1), [snapshots])
  const cols = cycleNos.slice(0, currentCycle + 1)
  const rows = diagram.rows.filter((r) => r.firstCol <= currentCycle)
  const zoom = zoomPref === 'fit' ? fitZoom : zoomPref

  const onEnter = useCallback(
    (row, tr) => {
      const label = tr.firstElementChild?.getBoundingClientRect()
      if (label) setHover({ row, left: label.right + 8, top: label.top })
      setHighlight(row.index)
    },
    [setHighlight],
  )
  const onLeave = () => {
    setHover(null)
    setHighlight(null)
  }

  useLayoutEffect(() => {
    const box = boxRef.current
    const table = tableRef.current
    if (!box || !table) return
    const measure = () => {
      const rect = table.getBoundingClientRect()
      const applied = Number(wrapRef.current?.style.zoom) || 1
      const naturalW = rect.width / applied
      const naturalH = rect.height / applied
      const availW = box.offsetWidth - 2
      const availH = box.offsetHeight - 2
      if (!naturalW || !naturalH || availW <= 0 || availH <= 0) return
      const next = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], (availW - 1) / naturalW, (availH - 1) / naturalH))
      setFitZoom((z) => (Math.abs(z - next) < 0.005 ? z : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    ro.observe(table)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    onFitZoom?.(fitZoom)
  }, [fitZoom, onFitZoom])

  useLayoutEffect(() => {
    const box = boxRef.current
    const wrap = wrapRef.current
    if (!box || !wrap) return
    const boxRect = box.getBoundingClientRect()
    const th = box.querySelector(`th[data-col="${currentCycle}"]`)
    if (th) {
      const r = th.getBoundingClientRect()
      const wrapRect = wrap.getBoundingClientRect()
      if (bandRef.current) {
        bandRef.current.style.left = `${(r.left - wrapRect.left) / zoom}px`
        bandRef.current.style.width = `${r.width / zoom}px`
        bandRef.current.style.opacity = '1'
      }
      const labelW = cornerRef.current?.getBoundingClientRect().width ?? 0
      const left = r.left - boxRect.left + box.scrollLeft
      const right = left + r.width
      if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth + 32
      else if (left - labelW < box.scrollLeft) box.scrollLeft = Math.max(0, left - labelW - 32)
    }
    const active = diagram.rows.filter((row) => row.firstCol <= currentCycle && row.cells[currentCycle])
    const youngest = active[active.length - 1]
    if (youngest) {
      const tr = box.querySelector(`tr[data-row="${youngest.id}"]`)
      if (tr) {
        const r = tr.getBoundingClientRect()
        const headH = theadRef.current?.getBoundingClientRect().height ?? 0
        const top = r.top - boxRect.top + box.scrollTop
        const bottom = top + r.height
        if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 8
        else if (top - headH < box.scrollTop) box.scrollTop = Math.max(0, top - headH - 8)
      }
    }
  }, [currentCycle, diagram, zoom])

  return (
    <div ref={boxRef} className="min-h-0 flex-1 overflow-auto rounded-lg border border-moss/50 bg-deep" onMouseLeave={onLeave}>
      <div ref={wrapRef} className="relative inline-block align-top" style={{ zoom, minWidth: `${100 / zoom}%` }}>
        <div
          ref={bandRef}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 z-0 border-x border-highlight/40 bg-highlight/[0.06] opacity-0 transition-[left] duration-200"
        />
        <table ref={tableRef} className="border-separate border-spacing-0 text-xs">
          <caption className="sr-only">Pipeline diagram: one row per fetched instruction, one column per clock cycle</caption>
          <thead ref={theadRef}>
            <tr>
              <th
                ref={cornerRef}
                scope="col"
                className={cx(LABEL_W, 'sticky left-0 top-0 z-30 border-b border-r border-moss/60 bg-deep px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-fog')}
              >
                Instruction · cycle →
              </th>
              {cols.map((no, c) => (
                <th
                  key={c}
                  data-col={c}
                  scope="col"
                  className={cx(
                    'sticky top-0 z-20 w-12 min-w-12 border-b border-moss/60 p-0 font-mono text-[12px] font-semibold tabular',
                    c === currentCycle ? 'bg-moss text-mint' : 'bg-deep text-fog',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => seek(c)}
                    className="h-full w-full px-0.5 py-1.5 hover:text-mint"
                    title={`Jump to cycle ${no}`}
                    aria-current={c === currentCycle ? 'true' : undefined}
                  >
                    {no}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Row
                key={row.id}
                row={row}
                upto={Math.min(currentCycle, row.lastCol)}
                currentCol={row.cells[currentCycle] ? currentCycle : -1}
                highlighted={row.index === highlightIndex}
                cycleNos={cycleNos}
                onEnter={onEnter}
              />
            ))}
          </tbody>
        </table>
      </div>
      <RowTooltip hover={hover} cycleNos={cycleNos} />
    </div>
  )
}
