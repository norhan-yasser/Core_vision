import { HardDrive } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { useMemoryView } from '../store/selectors.js'
import { useUI } from '../store/uiStore.js'
import { hex, word, cx } from '../lib/format.js'
import EmptyState from '../components/EmptyState.jsx'
import Legend from '../components/Legend.jsx'

/**
 * Addresses present in the data (.data words + any written address).
 * The current snapshot's memoryAccess is highlighted: blue = read, orange = write.
 */
export default function Memory() {
  const mode = useSim((s) => s.mode)
  const tick = useSim((s) => s.currentCycle)
  const base = useUI((s) => s.registerBase)
  const { rows, access } = useMemoryView()

  return (
    <section className="flex min-h-0 flex-[2] flex-col border-t border-moss/60">
      <header className="flex items-center justify-between px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-sage">Memory</h2>
        {access && (
          <span className={cx('font-mono text-[11px]', access.type === 'read' ? 'text-nottaken' : 'text-taken')}>
            {access.type} {hex(access.address)}
          </span>
        )}
      </header>
      {rows.length === 0 ? (
        <EmptyState compact icon={HardDrive} title="No data memory" message="This program has no .data words and no stores (yet)." />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5">
          <table className="w-full font-mono text-xs">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-fog">
                <th className="px-2 py-1 font-medium">Address</th>
                <th className="py-1 font-medium">Label</th>
                <th className="px-2 py-1 text-right font-medium">Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const hit = access && access.address === r.address ? access.type : null
                return (
                  <tr
                    key={hit ? `${r.address}-${tick}` : r.address}
                    className={cx(
                      hit === 'read' && 'bg-nottaken/20 text-nottaken',
                      hit === 'write' && 'bg-taken/20 text-taken',
                      !hit && 'text-mint',
                    )}
                  >
                    <td className="rounded-l px-2 py-[3px] tabular">{hex(r.address)}</td>
                    <td className="max-w-16 truncate py-[3px] text-sage">{r.label ?? ''}</td>
                    <td className="rounded-r px-2 py-[3px] text-right tabular">{word(r.value, base)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="px-3 py-2">
        {mode === 'trace' ? (
          <p className="text-[11px] text-fog">Showing initial .data values. Reads and writes are tracked in Pipeline mode.</p>
        ) : (
          <Legend items={['read', 'write']} />
        )}
      </div>
    </section>
  )
}
