import { useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import { usePredictorColors, predictorLabel } from '../../lib/predictors.js'
import { hex, cx } from '../../lib/format.js'

/**
 * Rows = predictors, columns = branches 1…N (runResult.results[].perBranch).
 * Top row = actual outcome (T orange / NT blue); cells ✓ green / ✗ red. Hover → tooltip.
 */
export default function MissHeatmap({ runResult }) {
  const PREDICTOR_COLORS = usePredictorColors()
  const [hover, setHover] = useState(null)
  const wrap = useRef(null)
  const trace = runResult?.trace ?? []
  const results = runResult?.results ?? []
  if (!trace.length) return <p className="text-sm text-fog">This program has no branches.</p>

  const show = (e, info) => {
    const box = wrap.current.getBoundingClientRect()
    const cell = e.currentTarget.getBoundingClientRect()
    setHover({ ...info, x: cell.left - box.left + wrap.current.scrollLeft + cell.width / 2, y: cell.top - box.top })
  }
  const labelEvery = trace.length > 40 ? 5 : 1
  const cell = 'size-[22px] shrink-0 rounded-[4px]'

  return (
    <div ref={wrap} className="relative overflow-x-auto pb-1" onMouseLeave={() => setHover(null)}>
      <div className="inline-flex min-w-full flex-col gap-[3px]">
        {/* branch numbers */}
        <div className="flex items-end gap-[3px]">
          <div className="sticky left-0 z-10 w-32 shrink-0 bg-deep pr-2 text-[10px] text-fog">Branch #</div>
          {trace.map((t, k) => (
            <div key={t.n} className="w-[22px] shrink-0 text-center font-mono text-[9px] text-fog">
              {(k + 1) % labelEvery === 0 || k === 0 ? t.n : ''}
            </div>
          ))}
          <div className="w-14 shrink-0" />
        </div>
        {/* actual */}
        <div className="flex items-center gap-[3px] border-b border-moss/50 pb-[3px]">
          <div className="sticky left-0 z-10 w-32 shrink-0 bg-deep pr-2 text-xs font-semibold text-mint">Actual</div>
          {trace.map((t) => (
            <div
              key={t.n}
              onMouseEnter={(e) => show(e, { kind: 'actual', t })}
              className={cx(cell, 'grid place-items-center font-mono text-[9px] font-bold', t.taken ? 'bg-heat-taken text-night' : 'bg-heat-nottaken text-night')}
            >
              {t.taken ? 'T' : 'N'}
            </div>
          ))}
          <div className="w-14 shrink-0 text-right text-[10px] text-fog">acc.</div>
        </div>
        {results.map((r) => {
          const judged = (r.correct ?? 0) + (r.incorrect ?? 0)
          return (
            <div key={r.predictor} className="flex items-center gap-[3px]">
              <div className="sticky left-0 z-10 flex w-32 shrink-0 items-center gap-2 bg-deep pr-2 text-xs text-sage">
                <span className="size-2 shrink-0 rounded-full" style={{ background: PREDICTOR_COLORS[r.predictor] }} aria-hidden />
                <span className="truncate">{predictorLabel(r.predictor)}</span>
              </div>
              {trace.map((t, k) => {
                const pb = r.perBranch?.[k]
                if (!pb) return <div key={t.n} className={cx(cell, 'bg-pine')} />
                return (
                  <div
                    key={t.n}
                    onMouseEnter={(e) => show(e, { kind: 'cell', t, pb, predictor: r.predictor })}
                    className={cx(
                      cell,
                      'grid place-items-center ring-1 ring-inset',
                      pb.correct ? 'bg-correct/20 text-correct ring-correct/30' : 'bg-wrong/30 text-wrong ring-wrong/50',
                      hover?.t?.n === t.n && 'outline-1 outline-highlight/60',
                    )}
                  >
                    {pb.correct ? <Check className="size-3" strokeWidth={3} aria-label="correct" /> : <X className="size-3" strokeWidth={3} aria-label="miss" />}
                  </div>
                )
              })}
              <div className="w-14 shrink-0 text-right font-mono text-xs text-mint">{judged > 0 ? `${r.accuracy}%` : '—'}</div>
            </div>
          )
        })}
      </div>

      {hover && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-20 w-max max-w-64 -translate-x-1/2 -translate-y-full rounded-md border border-moss bg-night px-2.5 py-1.5 text-[11px] text-mint shadow-pop"
          style={{ left: hover.x, top: hover.y - 6 }}
        >
          <div className="font-semibold">
            Branch #{hover.t.n} · <span className="font-mono">{hover.t.text}</span>
          </div>
          <div className="font-mono text-fog">PC {hex(hover.t.pc)}</div>
          {hover.kind === 'actual' ? (
            <div>Actual: {hover.t.taken ? 'Taken' : 'Not taken'}</div>
          ) : (
            <div>
              {predictorLabel(hover.predictor)}: predicted {hover.pb.predicted ? 'T' : 'NT'}, actual {hover.pb.actual ? 'T' : 'NT'} →{' '}
              <span className={hover.pb.correct ? 'text-correct' : 'text-wrong'}>{hover.pb.correct ? 'correct' : 'miss'}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
