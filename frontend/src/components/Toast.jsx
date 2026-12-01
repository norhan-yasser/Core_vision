import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { useToasts } from '../store/toastStore.js'
import { cx } from '../lib/format.js'

const TONE = {
  error: { icon: XCircle, cls: 'border-wrong/50 text-wrong' },
  success: { icon: CheckCircle2, cls: 'border-correct/40 text-correct' },
  warning: { icon: AlertTriangle, cls: 'border-stall/50 text-stall' },
  info: { icon: Info, cls: 'border-moss text-sage' },
}

/** Toast stack (bottom-right, above the status bar). */
export default function Toaster() {
  const toasts = useToasts((s) => s.toasts)
  const dismiss = useToasts((s) => s.dismiss)
  return (
    <div className="pointer-events-none fixed bottom-12 right-4 z-[60] flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => {
        const { icon: Icon, cls } = TONE[t.tone] ?? TONE.info
        return (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className={cx('pointer-events-auto flex animate-fade-in items-start gap-2.5 rounded-lg border bg-night/95 px-3 py-2.5 shadow-xl backdrop-blur', cls)}
          >
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p className="flex-1 text-sm text-mint">{t.message}</p>
            <button onClick={() => dismiss(t.id)} className="rounded p-0.5 text-fog hover:bg-pine hover:text-mint" aria-label="Dismiss">
              <X className="size-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
