import { AlertTriangle, Rows3 } from 'lucide-react'
import { useSim } from '../../store/simStore.js'
import { selectFailure } from '../../store/selectors.js'
import EmptyState from '../../components/EmptyState.jsx'
import RunButton from '../../components/RunButton.jsx'

export default function NeedsPipeline({ what = 'the pipeline' }) {
  const failed = useSim(selectFailure('pipeline'))
  const busy = useSim((s) => s.busy === 'run')
  return (
    <div className="rounded-xl border border-moss/60 bg-deep">
      <EmptyState
        icon={failed ? AlertTriangle : Rows3}
        title={failed ? `Run failed (${failed.code})` : busy ? 'Running…' : 'No pipeline run yet'}
        message={failed ? failed.message : `Write a program or pick a sample, then press Run to see ${what} cycle by cycle.`}
        action={<RunButton />}
      />
    </div>
  )
}
