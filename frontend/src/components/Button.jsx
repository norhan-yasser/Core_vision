import { Loader2 } from 'lucide-react'
import { cx } from '../lib/format.js'
import Tooltip from './Tooltip.jsx'

const VARIANT = {
  primary: 'bg-sage text-night hover:bg-mint font-semibold',
  secondary: 'bg-pine text-mint ring-1 ring-inset ring-moss hover:bg-moss',
  ghost: 'text-sage hover:bg-pine hover:text-mint',
  danger: 'text-wrong ring-1 ring-inset ring-wrong/40 hover:bg-wrong/10',
}
const SIZE = {
  sm: 'h-7 gap-1.5 text-xs',
  md: 'h-8 gap-2 text-sm',
}
const PAD = { sm: 'px-2', md: 'px-3' }
const SQUARE = { sm: 'w-7', md: 'w-8' }

/**
 * Button with optional icon and tooltip. When `disabled` is a string, it is shown as the tooltip
 * (the reason the button can't act) — never disable silently.
 */
export default function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  loading = false,
  disabled,
  tooltip,
  className,
  children,
  iconOnly = false,
  tooltipAlign = 'center',
  ...rest
}) {
  const isDisabled = Boolean(disabled) || loading
  const tip = typeof disabled === 'string' ? disabled : tooltip
  const btn = (
    <button
      type="button"
      disabled={isDisabled}
      aria-label={iconOnly ? (typeof tooltip === 'string' ? tooltip : rest['aria-label']) : rest['aria-label']}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-lg font-medium transition-colors duration-150',
        'disabled:pointer-events-none disabled:opacity-40',
        VARIANT[variant],
        SIZE[size],
        iconOnly ? SQUARE[size] : PAD[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon && <Icon className="size-4" aria-hidden />}
      {!iconOnly && children}
    </button>
  )
  return tip ? <Tooltip label={tip} align={tooltipAlign}>{btn}</Tooltip> : btn
}
