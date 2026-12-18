import { useMemo } from 'react'
import { PieChart, Play, Rows3, ListOrdered, GitBranch } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { hex } from '../lib/format.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import EmptyState from '../components/EmptyState.jsx'
import Button from '../components/Button.jsx'
import { TNBadge } from '../components/Badge.jsx'
import CycleBreakdown from './dashboard/CycleBreakdown.jsx'

function useBranchTrace() {
  const runResult = useSim((s) => s.runResult)
  const pipelineResult = useSim((s) => s.pipelineResult)
  return useMemo(() => {
    if (runResult?.trace) {
      return { source: 'Trace run', rows: runResult.trace.map((b) => ({ n: b.n, pc: b.pc, text: b.text, taken: b.taken })) }
    }
    if (pipelineResult?.snapshots) {
      const byPc = new Map((pipelineResult.program?.instructions ?? []).map((ins) => [ins.pc, ins.text]))
      const rows = pipelineResult.snapshots
        .filter((s) => s.branchResolved)
        .map((s, k) => ({ n: k + 1, pc: s.branchResolved.pc, text: byPc.get(s.branchResolved.pc) ?? '', taken: s.branchResolved.actual }))
      return { source: 'Pipeline run', rows }
    }
    return null
  }, [runResult, pipelineResult])
}

function BranchTrace({ trace }) {
  if (!trace.rows.length) return <p className="text-sm text-fog">This program executed no branches.</p>
  return (
    <div className="max-h-[28rem] overflow-y-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-deep text-left text-xs text-fog">
          <tr>
            <th scope="col" className="w-12 py-1.5 font-medium">n</th>
            <th scope="col" className="w-28 py-1.5 font-medium">PC</th>
            <th scope="col" className="py-1.5 font-medium">Instruction</th>
            <th scope="col" className="w-12 py-1.5 text-right font-medium">T/N</th>
          </tr>
        </thead>
        <tbody className="font-mono text-xs">
          {trace.rows.map((r) => (
            <tr key={r.n} className="border-t border-moss/30">
              <td className="py-1.5 text-fog tabular">{r.n}</td>
              <td className="py-1.5 text-sage tabular">{hex(r.pc)}</td>
              <td className="max-w-0 truncate py-1.5 text-mint" title={r.text}>
                {r.text}
              </td>
              <td className="py-1.5 text-right">
                <TNBadge taken={r.taken} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function Dashboard() {
  const pipelineResult = useSim((s) => s.pipelineResult)
  const busy = useSim((s) => s.busy)
  const emptySource = useSim((s) => !s.source.trim())
  const runPipeline = useSim((s) => s.runPipeline)
  const runTrace = useSim((s) => s.runTrace)
  const blocked = emptySource ? 'The editor is empty' : busy ? 'Working…' : false
  const trace = useBranchTrace()

  return (
    <>
      <PageHeader title="Dashboard" description="Where the cycles went and which branches ran." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel
          title="Where did the cycles go?"
          subtitle={pipelineResult ? 'Every clock cycle of the pipeline run, by what it was spent on' : 'Needs a Pipeline run'}
          icon={PieChart}
        >
          {pipelineResult ? (
            <CycleBreakdown metrics={pipelineResult.metrics} />
          ) : (
            <EmptyState
              compact
              icon={Rows3}
              message="Run in Pipeline mode to see cycles, stalls and flushes."
              action={
                <Button variant="primary" size="sm" icon={Play} onClick={runPipeline} loading={busy === 'pipeline'} disabled={blocked}>
                  Run pipeline
                </Button>
              }
            />
          )}
        </Panel>
        <Panel
          title="Branch trace"
          subtitle={trace ? `${trace.source} · ${trace.rows.length} branch${trace.rows.length === 1 ? '' : 'es'} in execution order` : 'Every executed branch and its outcome'}
          icon={GitBranch}
        >
          {trace ? (
            <BranchTrace trace={trace} />
          ) : (
            <EmptyState
              compact
              icon={ListOrdered}
              message="Run a trace to list every executed branch."
              action={
                <Button variant="primary" size="sm" icon={Play} onClick={runTrace} loading={busy === 'run'} disabled={blocked}>
                  Run trace
                </Button>
              }
            />
          )}
        </Panel>
      </div>
    </>
  )
}
