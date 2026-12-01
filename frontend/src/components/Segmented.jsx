import { cx } from '../lib/format.js'

/** Pill toggle group. options: [{ value, label, title? }] */
export default function Segmented({ options, value, onChange, size = 'sm', className, ariaLabel }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cx('inline-flex rounded-lg bg-night p-0.5 ring-1 ring-inset ring-moss', className)}>
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.title}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              'rounded-md font-medium transition-colors duration-150 disabled:opacity-40',
              size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-3 py-1 text-sm',
              active ? 'bg-moss text-mint shadow-sm' : 'text-fog hover:text-mint',
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
