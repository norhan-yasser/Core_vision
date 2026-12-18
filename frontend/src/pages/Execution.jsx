import { useEffect, useMemo, useRef } from 'react'
import { ListOrdered, Play, Code2, GitBranch } from 'lucide-react'
import { Link } from 'react-router'
import { useSim } from '../store/simStore.js'
import { useModeForPage } from '../store/selectors.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import EmptyState from '../components/EmptyState.jsx'
import Button from '../components/Button.jsx'
import ProgramListing from '../components/ProgramListing.jsx'
import WhatHappened from './execution/WhatHappened.jsx'
import BranchTable from './execution/BranchTable.jsx'

const EMPTY = []

export default function Execution() {
  useModeForPage('trace')
  const runResult = useSim((s) => s.runResult)
  const currentStep = useSim((s) => s.currentStep)
  const mode = useSim((s) => s.mode)
  const seek = useSim((s) => s.seek)
  const runTrace = useSim((s) => s.runTrace)
  const busy = useSim((s) => s.busy)
  const status = useSim((s) => s.status)
  const lastError = useSim((s) => s.lastError)
  const emptySource = useSim((s) => !s.source.trim())
  const symbols = useSim((s) => s.compileResult?.symbols)
  const listRef = useRef(null)

  const steps = runResult?.execution?.steps ?? EMPTY
  const instructions = runResult?.program?.instructions ?? EMPTY
  const trace = runResult?.trace ?? EMPTY
  const step = steps[currentStep] ?? null
  const ins = useMemo(() => instructions.find((i) => i.index === step?.index) ?? null, [instructions, step])
  const symbolAt = useMemo(() => Object.fromEntries(Object.entries(symbols ?? {}).map(([k, v]) => [v, k])), [symbols])

  /** Latest branch number executed at or before each step. */
  const lastBranchAt = useMemo(() => {
    const out = []
    let last = 0
    for (const st of steps) {
      if (st.branch) last = st.branch.n
      out.push(last)
    }
    return out
  }, [steps])
  const lastBranch = lastBranchAt[currentStep] ?? 0

  useEffect(() => {
    if (step == null) return
    const pos = instructions.findIndex((i) => i.index === step.index)
    listRef.current?.querySelectorAll('li')[pos]?.scrollIntoView({ block: 'nearest' })
  }, [step, instructions])

  if (!runResult) {
    const err = status === 'error' && lastError
    return (
      <>
        <PageHeader title="Execution & branch trace" description="Step through the program one executed instruction at a time and see every branch outcome it records." />
        <Panel>
          <EmptyState
            icon={ListOrdered}
            title={err ? 'The last run failed' : 'No trace yet'}
            message={err ? lastError.message : 'Run the program in Trace mode: it executes once, records every branch outcome, and replays the predictors on that trace.'}
            action={
              <div className="flex gap-2">
                <Button variant="primary" icon={Play} onClick={runTrace} loading={busy === 'run'} disabled={emptySource ? 'The editor is empty' : busy ? 'Working…' : false}>
                  Run trace
                </Button>
                <Link to="/" className="inline-flex h-8 items-center gap-2 rounded-lg bg-pine px-3 text-sm font-medium text-mint ring-1 ring-inset ring-moss hover:bg-moss">
                  <Code2 className="size-4" aria-hidden /> Open editor
                </Link>
              </div>
            }
          />
        </Panel>
      </>
    )
  }

  const total = steps.length
  const atEnd = currentStep >= total - 1
  const executed = runResult.execution?.instructionsExecuted

  return (
    <>
      <PageHeader title="Execution & branch trace" description="Trace mode: the program runs once; every branch outcome is recorded in order and later replayed by each predictor.">
        <Legend items={['taken', 'nottaken', 'changed', 'current', { label: 'Not reached yet', swatch: 'bg-sage/25' }]} />
      </PageHeader>

      <Panel
        className="mb-4"
        title="What happened"
        subtitle={mode === 'trace' ? 'Use the toolbar (or ← →) to step; drag to scrub' : 'Switching the toolbar to Trace mode…'}
        actions={
          <span className="font-mono text-sm text-mint tabular">
            Step {total ? currentStep + 1 : 0} <span className="text-fog">/ {total}</span>
          </span>
        }
      >
        <WhatHappened step={step} ins={ins} symbolAt={symbolAt} tick={currentStep} />
        <div className="mt-4 flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={Math.max(0, total - 1)}
            value={currentStep}
            onChange={(e) => seek(Number(e.target.value))}
            className="h-1 flex-1 cursor-pointer accent-sage"
            aria-label="Scrub through executed instructions"
            aria-valuetext={`Step ${currentStep + 1} of ${total}`}
          />
          <span className="w-56 text-right text-xs text-fog">
            {atEnd ? (
              <>
                Program finished · <span className="font-mono text-mint">{executed ?? total}</span> instructions executed
              </>
            ) : (
              <>
                <span className="font-mono text-mint">{lastBranch}</span> / {trace.length} branches recorded
              </>
            )}
          </span>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Program" subtitle="Current instruction outlined · hover links to the editor" icon={Code2} flush>
            <div ref={listRef} className="max-h-[26rem] overflow-y-auto p-2">
              <ProgramListing instructions={instructions} currentIndex={step?.index ?? null} />
            </div>
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel
            title="Branch trace"
            subtitle={`${trace.length} branch${trace.length === 1 ? '' : 'es'} executed · actual outcomes`}
            icon={GitBranch}
            flush
          >
            <BranchTable trace={trace} lastBranch={lastBranch} atBranch={Boolean(step?.branch)} />
          </Panel>
        </div>
      </div>
    </>
  )
}
