import { useEffect, useRef } from 'react'
import { hex, cx } from '../../lib/format.js'
import { TNBadge } from '../../components/Badge.jsx'

/** Branch trace: every executed branch with its actual outcome. Rows not reached yet are dimmed. */
export default function BranchTable({ trace, lastBranch, atBranch }) {
  const bodyRef = useRef(null)
  useEffect(() => {
    if (!lastBranch) return
    bodyRef.current?.querySelector(`[data-n="${lastBranch}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [lastBranch])

  if (!trace.length) return <p className="px-4 py-3 text-sm text-fog">No branches were executed.</p>

  return (
    <div className="max-h-80 overflow-y-auto">
      <table className="w-full font-mono text-xs">
        <thead className="sticky top-0 z-10 bg-deep">
          <tr className="text-left text-[10px] uppercase tracking-wider text-fog">
            <th className="px-4 py-2 font-semibold">#</th>
            <th className="py-2 font-semibold">PC</th>
            <th className="py-2 font-semibold">Instruction</th>
            <th className="px-4 py-2 text-right font-semibold">Actual</th>
          </tr>
        </thead>
        <tbody ref={bodyRef}>
          {trace.map((b) => {
            const reached = b.n <= lastBranch
            const current = b.n === lastBranch
            return (
              <tr
                key={b.n}
                data-n={b.n}
                className={cx(
                  'border-t border-moss/25 transition-opacity duration-200',
                  !reached && 'opacity-40',
                  current && (atBranch ? 'bg-moss/60 outline-2 -outline-offset-2 outline-highlight' : 'bg-pine'),
                )}
              >
                <td className="px-4 py-1.5 text-fog tabular">{b.n}</td>
                <td className="py-1.5 text-sage tabular">{hex(b.pc)}</td>
                <td className="py-1.5 text-mint">{b.text}</td>
                <td className="px-4 py-1.5 text-right">
                  <TNBadge taken={b.taken} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
