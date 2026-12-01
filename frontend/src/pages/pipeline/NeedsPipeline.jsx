import { AlertTriangle, Play, Rows3 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useSim } from '../../store/simStore.js'
import EmptyState from '../../components/EmptyState.jsx'
import Button from '../../components/Button.jsx'

/** Empty / error state shared by the Pipeline, Datapath and Signals pages. */
export default function NeedsPipeline({ what = 'the pipeline' }) {
  const s = useSim(
    useShallow((st) => ({
      status: st.status,
      lastError: st.lastError,
      busy: st.busy,
      hasSource: Boolean(st.source.trim()),
      hasTrace: Boolean(st.runResult),
      runPipeline: st.runPipeline,
    })),
  )
  const failed = s.status === 'error' && s.lastError
  const reason = !s.hasSource ? 'The editor is empty: write a program or pick a sample' : s.busy ? 'Working…' : false
  return (
    <div className="rounded-xl border border-moss/60 bg-deep">
      <EmptyState
        icon={failed ? AlertTriangle : Rows3}
        title={failed ? `Run failed (${s.lastError.code})` : 'No pipeline run yet'}
        message={
          failed
            ? s.lastError.message
            : s.hasTrace
              ? `Trace results exist, but ${what} needs a Pipeline-mode run (one snapshot per cycle).`
              : `Write a program or pick a sample, then run it in Pipeline mode to see ${what} cycle by cycle.`
        }
        action={
          <Button variant="primary" icon={Play} onClick={() => s.runPipeline()} loading={s.busy === 'pipeline'} disabled={reason}>
            Run pipeline
          </Button>
        }
      />
    </div>
  )
}
