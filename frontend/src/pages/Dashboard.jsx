import { useMemo } from 'react'
import { PieChart, Rows3, ListOrdered, GitBranch, AlertTriangle, Trophy } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { selectFailure } from '../store/selectors.js'
import { hex } from '../lib/format.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import EmptyState from '../components/EmptyState.jsx'
import RunButton from '../components/RunButton.jsx'
import { TNBadge } from '../components/Badge.jsx'
import CycleBreakdown from './dashboard/CycleBreakdown.jsx'
import BestPredictor from './dashboard/BestPredictor.jsx'
import { buildRows } from './compare/compareData.js'
import { usePredictorColors } from '../lib/predictors.js'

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
    <div className="max-h-[28rem] min-h-0 flex-1 overflow-y-auto xl:max-h-none">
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
  const runResult = useSim((s) => s.runResult)
  const compareResult = useSim((s) => s.compareResult)
  const pipelineFailure = useSim(selectFailure('pipeline'))
  const traceFailure = useSim(selectFailure('trace'))
  const compareFailure = useSim(selectFailure('compare'))
  const colors = usePredictorColors()
  const trace = useBranchTrace()
  const rows = useMemo(() => buildRows(runResult, compareResult, colors), [runResult, compareResult, colors])
  const hasCycles = rows.some((r) => r.cycles !== null)
  const hasAccuracy = rows.some((r) => r.accuracy !== null)
  const bestFailure = traceFailure && compareFailure ? compareFailure : null

  return (
    <div className="flex flex-col xl:h-[calc(100dvh-8rem)] xl:min-h-[26rem]">
      <PageHeader title="Dashboard" />
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="flex min-h-0 flex-col gap-4">
          <Panel title="Where did the cycles go?" icon={PieChart} className="shrink-0">
            {pipelineResult ? (
              <CycleBreakdown snapshots={pipelineResult.snapshots} />
            ) : (
              <EmptyState
                compact
                icon={pipelineFailure ? AlertTriangle : Rows3}
                message={pipelineFailure ? pipelineFailure.message : 'Press Run to see cycles, stalls and flushes.'}
                action={<RunButton size="sm" />}
              />
            )}
          </Panel>
          <Panel
            title={
              <>
                Best predictor{rows.length > 0 && !hasCycles && hasAccuracy && <span className="ml-2 text-xs font-normal text-fog">by accuracy</span>}
              </>
            }
            icon={Trophy}
            className="min-h-0 flex-1"
            bodyClassName="flex min-h-0 flex-col"
          >
            {rows.length > 0 && (hasCycles || hasAccuracy) ? (
              <BestPredictor rows={rows} />
            ) : rows.length > 0 ? (
              <p className="text-sm text-fog">No branches in this program, so the predictors cannot be ranked by accuracy.</p>
            ) : (
              <EmptyState
                compact
                icon={bestFailure ? AlertTriangle : Trophy}
                message={bestFailure ? bestFailure.message : 'Press Run to rank the selected predictors.'}
                action={<RunButton size="sm" />}
              />
            )}
          </Panel>
        </div>
        <Panel
          title="Branch trace"
          subtitle={trace ? `${trace.source} · ${trace.rows.length} branch${trace.rows.length === 1 ? '' : 'es'}` : undefined}
          icon={GitBranch}
          className="min-h-0"
          bodyClassName="flex min-h-0 flex-col"
        >
          {trace ? (
            <BranchTrace trace={trace} />
          ) : (
            <EmptyState
              compact
              icon={traceFailure ? AlertTriangle : ListOrdered}
              message={traceFailure ? traceFailure.message : 'Press Run to list every executed branch.'}
              action={<RunButton size="sm" />}
            />
          )}
        </Panel>
      </div>
    </div>
  )
}
