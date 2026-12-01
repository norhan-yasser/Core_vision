import { Check, X, ArrowRight } from 'lucide-react'
import { cx } from '../lib/format.js'

/**
 * One cell of the pipeline diagram (or a stage chip anywhere else).
 * kind: 'normal' | 'stall' | 'flush' | 'fwd' | 'bubble'
 * resolved: true (✓) | false (✗) | null — branch resolved in this cell
 */
const KIND = {
  normal: 'bg-moss/55 text-mint ring-moss',
  stall: 'bg-stall/20 text-stall ring-stall/60',
  flush: 'bg-wrong/15 text-wrong ring-wrong/60 line-through decoration-2',
  fwd: 'bg-fwd/20 text-fwd ring-fwd/60',
  bubble: 'bg-stripes text-fog ring-moss/60',
}

export default function StageCell({ stage, kind = 'normal', resolved = null, current = false, className, title }) {
  const label = kind === 'stall' ? 'stall' : kind === 'bubble' ? 'bubble' : stage
  return (
    <span
      title={title}
      className={cx(
        'relative inline-flex h-6 min-w-11 items-center justify-center gap-0.5 rounded-md px-1 font-mono text-[11px] font-semibold ring-1 ring-inset',
        KIND[kind] ?? KIND.normal,
        current && 'outline-2 outline-offset-1 outline-highlight',
        className,
      )}
    >
      {kind === 'fwd' && <ArrowRight className="size-3" strokeWidth={2.5} aria-label="forwarded" />}
      {label}
      {resolved === true && (
        <span className="absolute -right-1.5 -top-1.5 grid size-3.5 place-items-center rounded-full bg-correct text-night" aria-label="prediction correct">
          <Check className="size-2.5" strokeWidth={4} />
        </span>
      )}
      {resolved === false && (
        <span className="absolute -right-1.5 -top-1.5 grid size-3.5 place-items-center rounded-full bg-wrong text-night" aria-label="mispredicted">
          <X className="size-2.5" strokeWidth={4} />
        </span>
      )}
    </span>
  )
}
