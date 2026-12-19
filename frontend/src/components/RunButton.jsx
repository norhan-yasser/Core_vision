import { Play } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import Button from './Button.jsx'

export default function RunButton({ size }) {
  const runAll = useSim((s) => s.runAll)
  const busy = useSim((s) => s.busy)
  const empty = useSim((s) => !s.source.trim())
  const reason = empty ? 'The editor is empty' : busy ? 'Working…' : false
  return (
    <Button variant="primary" size={size} icon={Play} onClick={runAll} loading={busy === 'run'} disabled={reason}>
      Run
    </Button>
  )
}
