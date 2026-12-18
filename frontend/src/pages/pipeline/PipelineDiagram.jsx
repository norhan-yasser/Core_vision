import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSim } from '../../store/simStore.js'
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
          'sticky left-0 z-10 border-r border-moss/60 px-2 py-[3px] text-left font-mono text-[11px] font-normal',
          highlighted ? 'bg-pine' : 'bg-deep',
        )}
      >
        <span className="flex items-center gap-1.5">
          <span className="w-5 shrink-0 text-right text-fog">{row.index}</span>
          <span className={cx('min-w-0 flex-1 truncate', row.flushedCol !== null ? 'text-wrong/80 line-through' : 'text-mint')}>{row.text}</span>
          {row.occurrence > 1 && <span className="shrink-0 rounded bg-night px-1 text-[10px] text-sage">#{row.occurrence}</span>}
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

const MIN_ZOOM = 0.6

export default function PipelineDiagram({ diagram, snapshots, currentCycle }) {
  const highlightIndex = useSim((s) => s.highlightIndex)
  const setHighlight = useSim((s) => s.setHighlight)
  const seek = useSim((s) => s.seek)
  const [hover, setHover] = useState(null)
  const [fit, setFit] = useState({ avail: 0, headH: 30, rowH: 30 })
  const boxRef = useRef(null)
  const wrapRef = useRef(null)
  const bandRef = useRef(null)
  const cornerRef = useRef(null)
  const theadRef = useRef(null)
  const tbodyRef = useRef(null)

  const cycleNos = useMemo(() => snapshots.map((s, k) => s?.cycle ?? k + 1), [snapshots])
  const cols = cycleNos.slice(0, currentCycle + 1)
  const allRows = diagram.rows.filter((r) => r.firstCol <= currentCycle)

  const capacity = Math.max(1, Math.floor((fit.avail / MIN_ZOOM - fit.headH) / fit.rowH))
  const windowed = fit.avail > 0 && allRows.length > capacity
  const rows = windowed ? allRows.slice(allRows.length - capacity) : allRows
  const zoom = fit.avail > 0 ? Math.min(1, (fit.avail - 1) / (fit.headH + rows.length * fit.rowH)) : 1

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
    if (!box) return
    const measure = () => {
      const head = theadRef.current?.getBoundingClientRect().height ?? 0
      const body = tbodyRef.current
      const count = body?.rows.length ?? 0
      const headH = head ? head / zoom : 30
      const rowH = count ? body.getBoundingClientRect().height / zoom / count : 30
      const avail = box.clientHeight
      setFit((f) =>
        Math.abs(f.avail - avail) < 0.5 && Math.abs(f.headH - headH) < 0.5 && Math.abs(f.rowH - rowH) < 0.5 ? f : { avail, headH, rowH },
      )
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    return () => ro.disconnect()
  }, [zoom, rows.length])

  useLayoutEffect(() => {
    const box = boxRef.current
    const wrap = wrapRef.current
    if (!box || !wrap) return
    const th = box.querySelector(`th[data-col="${currentCycle}"]`)
    if (!th) return
    const r = th.getBoundingClientRect()
    const wrapRect = wrap.getBoundingClientRect()
    if (bandRef.current) {
      bandRef.current.style.left = `${(r.left - wrapRect.left) / zoom}px`
      bandRef.current.style.width = `${r.width / zoom}px`
      bandRef.current.style.opacity = '1'
    }
    const boxRect = box.getBoundingClientRect()
    const labelW = cornerRef.current?.getBoundingClientRect().width ?? 0
    const left = r.left - boxRect.left + box.scrollLeft
    const right = left + r.width
    if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth + 32
    else if (left - labelW < box.scrollLeft) box.scrollLeft = Math.max(0, left - labelW - 32)
  }, [currentCycle, diagram, rows.length, zoom])

  return (
    <div ref={boxRef} className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden rounded-lg border border-moss/50 bg-deep" onMouseLeave={onLeave}>
      <div ref={wrapRef} className="relative inline-block align-top" style={{ zoom, minWidth: `${100 / zoom}%` }}>
        <div
          ref={bandRef}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 border-x border-highlight/40 bg-highlight/[0.06] opacity-0 transition-[left] duration-200"
        />
        <table className="border-separate border-spacing-0 text-xs">
          <caption className="sr-only">Pipeline diagram: one row per fetched instruction, one column per clock cycle</caption>
          <thead ref={theadRef}>
            <tr>
              <th
                ref={cornerRef}
                scope="col"
                className={cx(LABEL_W, 'sticky left-0 z-30 border-b border-r border-moss/60 bg-deep px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-fog')}
              >
                {windowed ? `Last ${rows.length} of ${allRows.length} fetches` : 'Instruction · cycle →'}
              </th>
              {cols.map((no, c) => (
                <th
                  key={c}
                  data-col={c}
                  scope="col"
                  className={cx(
                    'w-12 min-w-12 border-b border-moss/60 p-0 font-mono text-[11px] font-semibold tabular',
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
          <tbody ref={tbodyRef}>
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
