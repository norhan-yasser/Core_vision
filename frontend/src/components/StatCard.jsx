import { cx } from '../lib/format.js'

const TONE_DOT = {
  correct: 'bg-correct',
  wrong: 'bg-wrong',
  stall: 'bg-stall',
  fwd: 'bg-fwd',
  taken: 'bg-taken',
  nottaken: 'bg-nottaken',
  accent: 'bg-sage',
}

/** A labelled number. Pass value = null/undefined to show "—" (never a made-up number). */
export default function StatCard({ label, value, unit, hint, tone, icon: Icon, className }) {
  const missing = value === null || value === undefined || value === ''
  return (
    <div className={cx('rounded-xl border border-moss/60 bg-deep px-4 py-3', className)}>
      <div className="flex items-center gap-2 text-xs font-medium text-fog">
        {tone && <span className={cx('size-2 rounded-full', TONE_DOT[tone])} aria-hidden />}
        {Icon && <Icon className="size-3.5" aria-hidden />}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span className={cx('font-mono text-2xl font-semibold tabular', missing ? 'text-fog' : 'text-mint')}>
          {missing ? '—' : value}
        </span>
        {!missing && unit && <span className="text-sm text-sage">{unit}</span>}
      </div>
      {hint && <p className="mt-1 truncate text-[11px] text-fog">{hint}</p>}
    </div>
  )
}
