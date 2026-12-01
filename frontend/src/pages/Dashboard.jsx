import { Link } from 'react-router'
import {
  LayoutDashboard,
  Play,
  Rows3,
  ListOrdered,
  Code2,
  Cpu,
  ToggleRight,
  BrainCircuit,
  BarChart3,
  PieChart,
  FileCode2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { selectInstructions } from '../store/selectors.js'
import { predictorLabel, counterLabel } from '../lib/predictors.js'
import { num, firstLine, cx } from '../lib/format.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import StatCard from '../components/StatCard.jsx'
import EmptyState from '../components/EmptyState.jsx'
import Button from '../components/Button.jsx'
import Badge from '../components/Badge.jsx'
import CycleBreakdown from './dashboard/CycleBreakdown.jsx'
import TraceAccuracy from './dashboard/TraceAccuracy.jsx'
import { findSample } from './editor/sampleMatch.js'

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const show = (v, digits = 2) => (isNum(v) ? num(v, digits) : null)

/** Build the stat cards from pipeline metrics, or from the trace run when only trace mode ran. */
function useStats() {
  const pipelineResult = useSim((s) => s.pipelineResult)
  const runResult = useSim((s) => s.runResult)
  const config = useSim((s) => s.config)

  if (pipelineResult?.metrics) {
    const m = pipelineResult.metrics
    const hasBranches = isNum(m.branches) && m.branches > 0
    return {
      origin: `Pipeline run · ${predictorLabel(config.predictor)}`,
      cards: [
        { label: 'Instructions', value: show(m.retiredInstructions), hint: 'retired' },
        { label: 'Branches', value: show(m.branches), hint: 'resolved in EX' },
        { label: 'Accuracy', value: hasBranches ? show(m.accuracy) : null, unit: '%', tone: 'correct', hint: hasBranches ? `${m.branches - (m.mispredictions ?? 0)} correct` : 'no branches' },
        { label: 'Misprediction', value: hasBranches ? show(m.mispredictionRate) : null, unit: '%', tone: 'wrong', hint: hasBranches ? `${m.mispredictions} mispredicted` : 'no branches' },
        { label: 'Total cycles', value: show(m.totalCycles) },
        { label: 'CPI', value: show(m.CPI), hint: 'cycles per instruction' },
        { label: 'IPC', value: show(m.IPC), hint: 'instructions per cycle' },
        { label: 'Stall cycles', value: show(m.stallCycles), tone: 'stall' },
        { label: 'Flushed instructions', value: show(m.flushedInstructions), tone: 'wrong' },
      ],
    }
  }

  if (runResult) {
    const results = runResult.results ?? []
    const picked = results.find((r) => r.predictor === config.predictor) ?? results.find((r) => r.predictor === runResult.winner) ?? results[0]
    const branches = runResult.trace?.length
    const judged = picked ? (picked.correct ?? 0) + (picked.incorrect ?? 0) : 0
    const hasBranches = isNum(branches) && branches > 0 && judged > 0
    const why = picked ? (picked.predictor === config.predictor ? 'selected predictor' : 'best predictor') : null
    const cycle = 'Run in Pipeline mode'
    return {
      origin: `Trace run · ${results.length} predictor${results.length === 1 ? '' : 's'}`,
      cards: [
        { label: 'Instructions', value: show(runResult.execution?.instructionsExecuted), hint: 'executed' },
        { label: 'Branches', value: show(branches), hint: 'in the trace' },
        {
          label: 'Accuracy',
          value: hasBranches ? show(picked.accuracy) : null,
          unit: '%',
          tone: 'correct',
          hint: picked ? `${predictorLabel(picked.predictor)} (${why})` : null,
        },
        {
          label: 'Misprediction',
          value: hasBranches ? show((100 * picked.incorrect) / judged) : null,
          unit: '%',
          tone: 'wrong',
          hint: picked ? `${picked.incorrect} of ${judged} · ${predictorLabel(picked.predictor)}` : null,
        },
        { label: 'Total cycles', value: null, hint: cycle },
        { label: 'CPI', value: null, hint: cycle },
        { label: 'IPC', value: null, hint: cycle },
        { label: 'Stall cycles', value: null, tone: 'stall', hint: cycle },
        { label: 'Flushed instructions', value: null, tone: 'wrong', hint: cycle },
      ],
    }
  }
  return null
}

function Row({ k, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-moss/25 py-1.5 last:border-0">
      <dt className="text-xs text-fog">{k}</dt>
      <dd className="min-w-0 truncate text-right text-sm text-mint">{children}</dd>
    </div>
  )
}

function Summary() {
  const samples = useSim((s) => s.samples)
  const source = useSim((s) => s.source)
  const config = useSim((s) => s.config)
  const compileResult = useSim((s) => s.compileResult)
  const instructions = useSim(selectInstructions)
  const pipelineResult = useSim((s) => s.pipelineResult)
  const runResult = useSim((s) => s.runResult)
  const sample = findSample(samples, source)
  const length = compileResult?.stats?.instructions ?? instructions?.length
  const check = pipelineResult?.check
  const modes = [pipelineResult && 'Pipeline', runResult && 'Trace'].filter(Boolean).join(' + ')

  return (
    <Panel title="Summary" subtitle="Program and configuration of these results" icon={FileCode2}>
      <dl>
        <Row k="Program">{sample ? sample.name : <span className="font-mono text-xs">{firstLine(source)}</span>}</Row>
        <Row k="Program length">{isNum(length) ? `${length} instructions` : '—'}</Row>
        {runResult?.execution && <Row k="Executed (trace)">{runResult.execution.instructionsExecuted} instructions</Row>}
        <Row k="Results">{modes || '—'}</Row>
        {pipelineResult && <Row k="Pipeline predictor">{predictorLabel(config.predictor)}</Row>}
        {runResult && <Row k="Trace predictors">{(runResult.results ?? []).map((r) => predictorLabel(r.predictor)).join(', ')}</Row>}
        <Row k="Table size">
          <span className="font-mono">{config.tableSize}</span>
        </Row>
        <Row k="Counter bits · history bits">
          <span className="font-mono">
            {config.counterBits} · {config.historyBits}
          </span>
        </Row>
        <Row k="Initial state">
          <span className="font-mono">
            {config.initialState} {counterLabel(config.initialState, config.counterBits)}
          </span>
        </Row>
        <Row k="Forwarding">{config.forwarding ? 'On' : 'Off'}</Row>
        <Row k="Branch resolution">
          <span className="font-mono">{config.branchResolution}</span>
        </Row>
        {check && (
          <Row k="Reference check">
            {check.matchesReference ? (
              <Badge tone="correct" mono={false}>
                <CheckCircle2 className="size-3" aria-hidden /> matches reference
              </Badge>
            ) : (
              <Badge tone="wrong" mono={false}>
                <AlertTriangle className="size-3" aria-hidden /> does not match
              </Badge>
            )}
          </Row>
        )}
      </dl>
    </Panel>
  )
}

const LINKS = [
  { to: '/pipeline', label: 'Pipeline', icon: Rows3, needs: 'pipeline' },
  { to: '/datapath', label: 'Datapath', icon: Cpu, needs: 'pipeline' },
  { to: '/signals', label: 'Signals', icon: ToggleRight, needs: 'pipeline' },
  { to: '/execution', label: 'Execution', icon: ListOrdered, needs: 'trace' },
  { to: '/predictor', label: 'Predictor', icon: BrainCircuit, needs: 'any' },
  { to: '/compare', label: 'Compare', icon: BarChart3, needs: 'none' },
]

function QuickLinks() {
  const hasPipeline = useSim((s) => Boolean(s.pipelineResult))
  const hasTrace = useSim((s) => Boolean(s.runResult))
  const ready = (n) => n === 'none' || (n === 'pipeline' && hasPipeline) || (n === 'trace' && hasTrace) || (n === 'any' && (hasPipeline || hasTrace))
  return (
    <Panel title="Explore" subtitle="Pages with data for this run">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
        {LINKS.map(({ to, label, icon: Icon, needs }) => {
          const ok = ready(needs)
          return (
            <Link
              key={to}
              to={to}
              className={cx(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm ring-1 ring-inset transition-colors duration-150',
                ok ? 'bg-pine text-mint ring-moss hover:bg-moss' : 'text-fog ring-moss/40 hover:text-mint',
              )}
            >
              <Icon className="size-4 shrink-0 text-sage" aria-hidden />
              <span className="min-w-0">
                <span className="block truncate">{label}</span>
                {!ok && <span className="block truncate text-[10px] text-fog">needs a {needs === 'trace' ? 'Trace' : 'Pipeline'} run</span>}
              </span>
            </Link>
          )
        })}
      </div>
    </Panel>
  )
}

export default function Dashboard() {
  const stats = useStats()
  const pipelineResult = useSim((s) => s.pipelineResult)
  const runResult = useSim((s) => s.runResult)
  const status = useSim((s) => s.status)
  const lastError = useSim((s) => s.lastError)
  const busy = useSim((s) => s.busy)
  const emptySource = useSim((s) => !s.source.trim())
  const runPipeline = useSim((s) => s.runPipeline)
  const runTrace = useSim((s) => s.runTrace)
  const blocked = emptySource ? 'The editor is empty' : busy ? 'Working…' : false

  if (!stats) {
    const err = status === 'error' && lastError
    return (
      <>
        <PageHeader title="Dashboard" description="Headline numbers for the current program and configuration." />
        <Panel>
          <EmptyState
            icon={LayoutDashboard}
            title={err ? 'The last run failed' : 'Nothing has run yet'}
            message={err ? lastError.message : 'Write a program or pick a sample, then press Run.'}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="primary" icon={Rows3} onClick={runPipeline} loading={busy === 'pipeline'} disabled={blocked}>
                  Run pipeline
                </Button>
                <Button icon={ListOrdered} onClick={runTrace} loading={busy === 'run'} disabled={blocked}>
                  Run trace
                </Button>
                <Link to="/editor" className="inline-flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium text-sage hover:bg-pine hover:text-mint">
                  <Code2 className="size-4" aria-hidden /> Open editor
                </Link>
              </div>
            }
          />
        </Panel>
      </>
    )
  }

  return (
    <>
      <PageHeader title="Dashboard" description="Headline numbers for the current program and configuration.">
        <Badge tone="accent" mono={false} className="px-2 py-1 text-xs">
          {stats.origin}
        </Badge>
      </PageHeader>

      <div className="mb-4 grid grid-cols-3 gap-3 lg:grid-cols-5 2xl:grid-cols-9">
        {stats.cards.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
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
                message="Trace mode measures accuracy only. Run in Pipeline mode to see cycles, stalls and flushes."
                action={
                  <Button variant="primary" size="sm" icon={Play} onClick={runPipeline} loading={busy === 'pipeline'} disabled={blocked}>
                    Run pipeline
                  </Button>
                }
              />
            )}
          </Panel>
          {runResult && (
            <Panel title="Predictor accuracy (trace)" subtitle={`Same branch trace replayed by ${runResult.results?.length ?? 0} predictors · best first`} icon={BrainCircuit}>
              <TraceAccuracy runResult={runResult} />
            </Panel>
          )}
          <QuickLinks />
        </div>
        <Summary />
      </div>
    </>
  )
}
