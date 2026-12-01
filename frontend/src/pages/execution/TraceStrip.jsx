import { useMemo } from 'react'
import { hex, cx } from '../../lib/format.js'

/**
 * The "shape" of the program: one row per distinct branch PC, one column per executed branch (time
 * order). A cell is T (orange) or NT (blue) when that row's branch executed at that time, empty otherwise.
 */
export default function TraceStrip({ trace, lastBranch }) {
  const rows = useMemo(() => {
    const seen = new Map()
    for (const b of trace) if (!seen.has(b.pc)) seen.set(b.pc, b.text)
    return [...seen.entries()].map(([pc, text]) => ({ pc, text }))
  }, [trace])

  if (!trace.length) return <p className="text-sm text-fog">This program executed no branches.</p>

  return (
    <div className="overflow-x-auto pb-1">
      <table className="border-separate border-spacing-[3px] font-mono text-[10px]">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-deep pr-3 text-left font-medium text-fog">branch PC</th>
            {trace.map((b) => (
              <th
                key={b.n}
                scope="col"
                className={cx('w-5 text-center font-medium tabular', b.n === lastBranch ? 'text-mint' : b.n > lastBranch ? 'text-fog/50' : 'text-fog')}
              >
                {b.n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.pc}>
              <th scope="row" className="sticky left-0 z-10 max-w-52 bg-deep pr-3 text-left font-normal">
                <span className="block text-sage tabular">{hex(row.pc)}</span>
                <span className="block truncate text-[11px] text-mint" title={row.text}>
                  {row.text}
                </span>
              </th>
              {trace.map((b) => {
                const here = b.pc === row.pc
                const future = b.n > lastBranch
                const latest = b.n === lastBranch
                return (
                  <td key={b.n} className="p-0">
                    {here ? (
                      <span
                        title={`Branch #${b.n} · ${hex(b.pc)} · ${b.taken ? 'Taken' : 'Not taken'}${future ? ' (not reached yet)' : ''}`}
                        className={cx(
                          'grid size-5 place-items-center rounded-[4px] text-[9px] font-bold text-night transition-opacity duration-200',
                          b.taken ? 'bg-taken' : 'bg-nottaken',
                          future && 'opacity-30',
                          latest && 'outline-2 outline-offset-1 outline-highlight',
                        )}
                      >
                        {b.taken ? 'T' : 'N'}
                      </span>
                    ) : (
                      <span className={cx('grid size-5 place-items-center rounded-[4px]', latest && 'bg-highlight/5')} aria-hidden>
                        <span className="size-1 rounded-full bg-moss/60" />
                      </span>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
