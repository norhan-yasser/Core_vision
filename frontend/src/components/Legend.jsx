import { cx } from '../lib/format.js'

/**
 * Small inline legend. Every page that uses semantic colors shows one.
 * items: [{ label, swatch: '<tailwind classes for the square>' }] or keys of LEGEND_ITEMS.
 */
export const LEGEND_ITEMS = {
  correct: { label: 'Correct', swatch: 'bg-correct' },
  wrong: { label: 'Mispredict', swatch: 'bg-wrong' },
  flush: { label: 'Flushed', swatch: 'bg-wrong/25 ring-1 ring-inset ring-wrong' },
  stall: { label: 'Stall', swatch: 'bg-stall/30 ring-1 ring-inset ring-stall' },
  fwd: { label: 'Forwarded', swatch: 'bg-fwd/30 ring-1 ring-inset ring-fwd' },
  taken: { label: 'Taken', swatch: 'bg-taken' },
  nottaken: { label: 'Not taken', swatch: 'bg-nottaken' },
  changed: { label: 'Changed', swatch: 'bg-changed/40 ring-1 ring-inset ring-changed' },
  current: { label: 'Current', swatch: 'ring-2 ring-inset ring-highlight' },
  bubble: { label: 'Bubble', swatch: 'bg-stripes ring-1 ring-inset ring-moss' },
  read: { label: 'Memory read', swatch: 'bg-nottaken/30 ring-1 ring-inset ring-nottaken' },
  write: { label: 'Memory write', swatch: 'bg-taken/30 ring-1 ring-inset ring-taken' },
}

export default function Legend({ items, className }) {
  const list = items.map((it) => (typeof it === 'string' ? LEGEND_ITEMS[it] : it)).filter(Boolean)
  return (
    <ul className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-sage', className)} aria-label="Legend">
      {list.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span className={cx('inline-block size-3 rounded-[3px]', it.swatch)} aria-hidden />
          {it.label}
        </li>
      ))}
    </ul>
  )
}
