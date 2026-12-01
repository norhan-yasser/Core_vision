import { cx } from '../lib/format.js'

/** Card container used by every page. */
export default function Panel({ title, subtitle, actions, children, className, bodyClassName, icon: Icon, flush = false }) {
  return (
    <section className={cx('flex min-w-0 flex-col rounded-xl border border-moss/60 bg-deep shadow-[0_1px_0_rgb(218_241_222/0.03)_inset]', className)}>
      {(title || actions) && (
        <header className="flex min-h-11 items-center justify-between gap-3 border-b border-moss/50 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {Icon && <Icon className="size-4 shrink-0 text-sage" aria-hidden />}
            <div className="min-w-0">
              {title && <h2 className="truncate text-sm font-semibold text-mint">{title}</h2>}
              {subtitle && <p className="truncate text-xs text-fog">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(flush ? '' : 'p-4', 'min-h-0 flex-1', bodyClassName)}>{children}</div>
    </section>
  )
}
