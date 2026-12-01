import { Check, X } from 'lucide-react'
import { cx } from '../lib/format.js'

export const BADGE_TONES = {
  taken: 'bg-taken/15 text-taken ring-taken/40',
  nottaken: 'bg-nottaken/15 text-nottaken ring-nottaken/40',
  correct: 'bg-correct/15 text-correct ring-correct/40',
  wrong: 'bg-wrong/15 text-wrong ring-wrong/40',
  stall: 'bg-stall/15 text-stall ring-stall/40',
  fwd: 'bg-fwd/15 text-fwd ring-fwd/40',
  changed: 'bg-changed/15 text-changed ring-changed/40',
  accent: 'bg-accent/15 text-sage ring-accent/40',
  muted: 'bg-pine text-fog ring-moss',
  solid: 'bg-sage text-night ring-sage',
}

export default function Badge({ tone = 'muted', children, className, title, mono = true }) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-4 ring-1 ring-inset',
        mono && 'font-mono',
        BADGE_TONES[tone] ?? BADGE_TONES.muted,
        className,
      )}
    >
      {children}
    </span>
  )
}

/** T (orange) / NT (blue) badge. Renders "—" when the value is missing. */
export function TNBadge({ taken, long = false, className }) {
  if (taken === null || taken === undefined) return <Badge className={className}>—</Badge>
  return (
    <Badge tone={taken ? 'taken' : 'nottaken'} className={className} title={taken ? 'Taken' : 'Not taken'}>
      {long ? (taken ? 'Taken' : 'Not taken') : taken ? 'T' : 'NT'}
    </Badge>
  )
}

/** Correct (green ✓) / Mispredicted (red ✗). */
export function ResultBadge({ correct, long = true, className }) {
  if (correct === null || correct === undefined) return <Badge className={className}>—</Badge>
  return (
    <Badge tone={correct ? 'correct' : 'wrong'} className={className} mono={false}>
      {correct ? <Check className="size-3" strokeWidth={3} aria-hidden /> : <X className="size-3" strokeWidth={3} aria-hidden />}
      {long ? (correct ? 'Correct' : 'Mispredicted') : null}
    </Badge>
  )
}
