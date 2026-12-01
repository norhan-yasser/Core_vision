import { X } from 'lucide-react'
import Panel from '../../components/Panel.jsx'
import Badge from '../../components/Badge.jsx'
import Button from '../../components/Button.jsx'
import { formatDate, num, cx } from '../../lib/format.js'
import { predictorLabel, PREDICTOR_COLORS } from '../../lib/predictors.js'
import { summarize, programName, predictorsText, METRIC_ROWS, CONFIG_ROWS, MODE_LABEL } from './historyModel.js'

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Two history entries side by side; differences are highlighted. */
export default function HistoryCompare({ a, b, onClose }) {
  const sa = summarize(a)
  const sb = summarize(b)
  const metricRows = METRIC_ROWS.map((r) => ({ ...r, va: r.get(a, sa), vb: r.get(b, sb) })).filter((r) => r.va !== null || r.vb !== null)

  // per-predictor accuracy (trace / compare entries)
  const acc = (e) => Object.fromEntries((e.metrics?.results ?? []).map((r) => [r.predictor, r]))
  const accA = acc(a)
  const accB = acc(b)
  const accPreds = [...new Set([...Object.keys(accA), ...Object.keys(accB)])]

  const better = (row, mine, other) => {
    if (!row.better || mine === null || other === null || mine === other) return false
    return row.better === 'high' ? mine > other : mine < other
  }

  return (
    <Panel
      className="mb-4"
      title="Selected runs side by side"
      subtitle="Highlighted rows differ · underlined = the better value"
      actions={<Button variant="ghost" size="sm" iconOnly icon={X} onClick={onClose} tooltip="Close comparison" />}
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-moss/60 text-left">
              <th className="w-1/3 py-2 pr-3 text-[11px] font-medium uppercase tracking-wider text-fog" />
              {[a, b].map((e, k) => (
                <th key={e.id} className="px-3 py-2 align-top font-normal">
                  <div className="text-xs text-fog">Run {k === 0 ? 'A' : 'B'} · {formatDate(e.date)}</div>
                  <div className="truncate font-medium text-mint">{programName(e)}</div>
                  <div className="mt-1 flex gap-1.5">
                    <Badge tone="accent" mono={false}>
                      {MODE_LABEL[e.mode] ?? e.mode}
                    </Badge>
                    <Badge mono={false}>{predictorsText(summarize(e).predictors)}</Badge>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={3} className="pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-sage">
                Metrics
              </td>
            </tr>
            {metricRows.map((r) => {
              const diff = !same(r.va, r.vb)
              return (
                <tr key={r.label} className={cx('border-b border-moss/30', diff && 'bg-moss/25')}>
                  <td className="py-1.5 pr-3 text-sage">{r.label}</td>
                  {[
                    [r.va, r.vb],
                    [r.vb, r.va],
                  ].map(([mine, other], k) => (
                    <td key={k} className={cx('px-3 py-1.5 font-mono tabular', mine === null ? 'text-fog' : better(r, mine, other) ? 'font-semibold text-mint underline decoration-sage decoration-2 underline-offset-4' : 'text-mint')}>
                      {mine === null ? '—' : num(mine)}
                    </td>
                  ))}
                </tr>
              )
            })}
            {accPreds.length > 0 && (
              <>
                <tr>
                  <td colSpan={3} className="pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-sage">
                    Accuracy by predictor
                  </td>
                </tr>
                {accPreds.map((p) => {
                  const va = accA[p]?.accuracy ?? null
                  const vb = accB[p]?.accuracy ?? null
                  return (
                    <tr key={p} className={cx('border-b border-moss/30', !same(va, vb) && 'bg-moss/25')}>
                      <td className="py-1.5 pr-3 text-sage">
                        <span className="mr-2 inline-block size-2 rounded-full" style={{ background: PREDICTOR_COLORS[p] }} aria-hidden />
                        {predictorLabel(p)}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-mint">{va === null ? '—' : `${num(va)}%`}</td>
                      <td className="px-3 py-1.5 font-mono text-mint">{vb === null ? '—' : `${num(vb)}%`}</td>
                    </tr>
                  )
                })}
              </>
            )}
            <tr>
              <td colSpan={3} className="pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-sage">
                Configuration
              </td>
            </tr>
            {CONFIG_ROWS.map((c) => {
              const va = a.config?.[c.key]
              const vb = b.config?.[c.key]
              const diff = !same(va, vb)
              const fmt = c.fmt ?? ((v) => (v === undefined || v === null ? '—' : String(v)))
              return (
                <tr key={c.key} className={cx('border-b border-moss/30', diff && 'bg-stall/10')}>
                  <td className={cx('py-1.5 pr-3', diff ? 'text-stall' : 'text-sage')}>{c.label}</td>
                  <td className="px-3 py-1.5 font-mono text-xs text-mint">{fmt(va)}</td>
                  <td className="px-3 py-1.5 font-mono text-xs text-mint">{fmt(vb)}</td>
                </tr>
              )
            })}
            <tr className={cx(a.source !== b.source && 'bg-stall/10')}>
              <td className={cx('py-1.5 pr-3', a.source !== b.source ? 'text-stall' : 'text-sage')}>Program source</td>
              <td colSpan={2} className="px-3 py-1.5 text-xs text-mint">
                {a.source === b.source ? 'Identical' : 'Different programs'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
  )
}
