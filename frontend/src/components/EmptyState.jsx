import { Inbox } from 'lucide-react'
import { cx } from '../lib/format.js'

export default function EmptyState({ icon: Icon = Inbox, title, message, action, className, compact = false }) {
  return (
    <div className={cx('flex flex-col items-center justify-center text-center', compact ? 'gap-2 py-6' : 'gap-3 py-14', className)}>
      <div className={cx('grid place-items-center rounded-2xl bg-pine text-sage ring-1 ring-moss', compact ? 'size-9' : 'size-12')}>
        <Icon className={compact ? 'size-4' : 'size-5'} aria-hidden />
      </div>
      {title && <h3 className="text-sm font-semibold text-mint">{title}</h3>}
      {message && <p className="max-w-sm text-sm text-fog">{message}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  )
}
