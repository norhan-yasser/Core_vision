import { useShallow } from 'zustand/react/shallow'
import { useSim } from '../store/simStore.js'
import { selectSnapshot, selectTotal, selectIndex } from '../store/selectors.js'
import { predictorLabel } from '../lib/predictors.js'
import { USE_MOCK, API_URL } from '../api/client.js'
import { cx } from '../lib/format.js'

const STATUS = {
  idle: { label: 'Idle', dot: 'bg-fog' },
  compiled: { label: 'Compiled', dot: 'bg-sage' },
  running: { label: 'Running', dot: 'bg-mint animate-pulse' },
  paused: { label: 'Paused', dot: 'border border-sage bg-transparent' },
  finished: { label: 'Finished', dot: 'bg-mint' },
  error: { label: 'Error', dot: 'bg-wrong' },
}

const Sep = () => <span className="text-moss" aria-hidden>·</span>

export default function StatusBar() {
  const s = useSim(
    useShallow((st) => ({
      status: st.status,
      mode: st.mode,
      busy: st.busy,
      predictor: st.config.predictor,
      predictors: st.config.predictors,
      forwarding: st.config.forwarding,
      hasPipeline: Boolean(st.pipelineResult),
      hasRun: Boolean(st.runResult),
      instructions: st.compileResult?.stats?.instructions ?? st.compileResult?.instructions?.length ?? null,
      errorCount: st.errors.length,
    })),
  )
  const snap = useSim(selectSnapshot)
  const total = useSim(selectTotal)
  const index = useSim(selectIndex)
  const st = STATUS[s.status] ?? STATUS.idle

  let position = null
  if (s.mode === 'pipeline' && s.hasPipeline) position = `Cycle ${snap?.cycle ?? index + 1} / ${total}`
  else if (s.mode === 'trace' && s.hasRun) position = `Step ${index + 1} / ${total}`

  return (
    <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-moss/60 bg-deep px-3 text-xs text-sage" aria-live="polite">
      {position ? <span className="font-mono tabular text-mint">{position}</span> : <span className="text-fog">No results</span>}
      <Sep />
      <span className="flex items-center gap-1.5">
        <span className={cx('inline-block size-2 rounded-full', st.dot)} aria-hidden />
        {s.busy ? 'Working…' : st.label}
        {s.status === 'compiled' && s.instructions != null && <span className="text-fog">({s.instructions} instructions)</span>}
        {s.status === 'error' && s.errorCount > 0 && <span className="text-wrong">({s.errorCount} line error{s.errorCount > 1 ? 's' : ''})</span>}
      </span>
      <Sep />
      <span>
        Mode: <span className="text-mint">{s.mode === 'pipeline' ? 'Pipeline' : 'Trace'}</span>
      </span>
      <Sep />
      <span>
        Predictor:{' '}
        <span className="text-mint">
          {s.mode === 'pipeline' ? predictorLabel(s.predictor) : `${s.predictors.length} predictor${s.predictors.length > 1 ? 's' : ''}`}
        </span>
      </span>
      <Sep />
      <span>
        Forwarding <span className={s.forwarding ? 'text-mint' : 'text-stall'}>{s.forwarding ? 'ON' : 'OFF'}</span>
      </span>
      <span className="ml-auto hidden items-center gap-3 text-fog lg:flex">
        <span>
          <kbd className="font-mono text-sage">Space</kbd> play · <kbd className="font-mono text-sage">← →</kbd> step · <kbd className="font-mono text-sage">⇧→</kbd> instr
        </span>
        <Sep />
        {USE_MOCK ? <span className="font-mono font-semibold text-stall">MOCK DATA</span> : <span className="font-mono">{API_URL || 'same origin'}</span>}
      </span>
    </footer>
  )
}
