import { counterLabel, counterLongLabel } from '../../lib/predictors.js'
import { cx } from '../../lib/format.js'
import { counterTone } from './counterTone.js'

// Full class strings (Tailwind needs to see them literally).
const TONE = {
  takenStrong: 'bg-taken/40 text-mint ring-taken/70',
  takenMid: 'bg-taken/25 text-taken ring-taken/50',
  takenWeak: 'bg-taken/12 text-taken ring-taken/35',
  ntStrong: 'bg-nottaken/40 text-mint ring-nottaken/70',
  ntMid: 'bg-nottaken/25 text-nottaken ring-nottaken/50',
  ntWeak: 'bg-nottaken/12 text-nottaken ring-nottaken/35',
}

/**
 * Grid of `table.length` counters: index + state label, colored by side.
 * usedIndex → highlight outline; changed (Set) → pulse once (keyed by stepKey).
 */
export default function PatternTable({ table, bits, usedIndex = null, changed, stepKey, title, compact = false, labelFor }) {
  if (!Array.isArray(table)) return <p className="text-sm text-fog">No table in the predictor state.</p>
  return (
    <div>
      {title && <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-sage">{title}</h3>}
      <div
        className={cx('grid gap-1.5', compact ? 'grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(3.4rem,1fr))]')}
        role="list"
      >
        {table.map((v, i) => {
          const used = i === usedIndex
          const isChanged = changed?.has(i)
          const label = labelFor ? labelFor(v) : counterLabel(v, bits)
          return (
            <div
              role="listitem"
              key={isChanged ? `${i}-${stepKey}` : i}
              title={`Entry ${i}: ${labelFor ? label : counterLongLabel(v, bits)} (${v})${used ? ' · used now' : ''}${isChanged ? ' · updated' : ''}`}
              className={cx(
                'flex flex-col items-center justify-center rounded-md ring-1 ring-inset',
                compact ? 'py-1' : 'py-1.5',
                TONE[counterTone(v, bits)],
                used && 'outline-2 outline-offset-1 outline-highlight',
                isChanged && 'cv-pulse',
              )}
            >
              <span className="font-mono text-[10px] leading-none text-fog">{i}</span>
              <span className={cx('mt-0.5 font-mono font-semibold leading-none', compact ? 'text-[11px]' : 'text-xs')}>{label}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
