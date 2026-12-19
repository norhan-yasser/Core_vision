import { useEffect, useRef, useState } from 'react'
import { cx } from '../lib/format.js'

const ALIGN = {
  center: 'left-1/2 -translate-x-1/2',
  start: 'left-0',
  end: 'right-0',
}

/**
 * Tooltip shown on hover (after 300 ms) or keyboard focus. It is only rendered while open, so a
 * hidden tooltip never widens the page. The wrapper receives hover even when the child is a
 * disabled button (buttons use disabled:pointer-events-none).
 * align: 'center' | 'start' | 'end' — use 'end' near the right edge of the screen.
 */
export default function Tooltip({ label, children, side = 'bottom', align = 'center', className, wrapperClassName }) {
  const [open, setOpen] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  if (!label) return children

  const show = (delay) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(true), delay)
  }
  const hide = () => {
    clearTimeout(timer.current)
    setOpen(false)
  }

  return (
    <span
      className={cx('relative inline-flex', wrapperClassName)}
      onMouseEnter={() => show(300)}
      onMouseLeave={hide}
      onFocus={() => show(0)}
      onBlur={hide}
      onMouseDown={hide}
    >
      {children}
      {open && (
        <span
          role="tooltip"
          className={cx(
            'pointer-events-none absolute z-50 w-max max-w-64 animate-fade-in rounded-md border border-moss bg-night px-2 py-1 text-[11px] font-normal leading-snug text-mint shadow-pop',
            ALIGN[align] ?? ALIGN.center,
            side === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5',
            className,
          )}
        >
          {label}
        </span>
      )}
    </span>
  )
}
