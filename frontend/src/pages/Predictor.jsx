import { useState } from 'react'
import { BrainCircuit, ChevronLeft, ChevronRight, ChevronsRight, RotateCcw, ArrowRight, AlertTriangle, ListOrdered, Rows3 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useSim } from '../store/simStore.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import EmptyState from '../components/EmptyState.jsx'
import Button from '../components/Button.jsx'
import Segmented from '../components/Segmented.jsx'
import Badge, { TNBadge, ResultBadge } from '../components/Badge.jsx'
import HexValue from '../components/HexValue.jsx'
import {
  predictorLabel,
  PREDICTOR_COLORS,
  PREDICTOR_DESCRIPTIONS,
  STATIC_RULES,
  counterBitsFor,
  counterLongLabel,
  isStatic,
  tournamentIndexes,
  tournamentLocalBits,
  TOURNAMENT_GLOBAL_BITS,
} from '../lib/predictors.js'
import { hex, cx } from '../lib/format.js'
import AnimStyles from './predictor/AnimStyles.jsx'
import PatternTable from './predictor/PatternTable.jsx'
import FsmDiagram from './predictor/FsmDiagram.jsx'
import GhrView from './predictor/GhrView.jsx'
import TournamentView from './predictor/TournamentView.jsx'
import BranchHistory from './predictor/BranchHistory.jsx'
import { usePredictorView, changedIndexes } from './predictor/usePredictorView.js'

const EMPTY = []

const LEGEND = [
  'taken',
  'nottaken',
  'correct',
  'wrong',
  { label: 'Entry used now', swatch: 'ring-2 ring-inset ring-highlight' },
  { label: 'Previous FSM state', swatch: 'border border-dashed border-mint' },
]

/** Static predictors: the rule, applied to the current branch. */
function StaticRule({ predictor, branch, predicted }) {
  const backward = branch?.target != null && branch?.pc != null ? branch.target < branch.pc : null
  return (
    <div className="space-y-3">
      <p className="text-sm text-mint">{STATIC_RULES[predictor]}</p>
      {branch && (
        <p className="rounded-lg bg-night/70 px-3 py-2 font-mono text-xs text-sage ring-1 ring-inset ring-moss">
          {predictor === 'btfnt' && backward !== null ? (
            <>
              target {hex(branch.target)} {backward ? '<' : '≥'} PC {hex(branch.pc)} → {backward ? 'backward' : 'forward'} branch → predict{' '}
            </>
          ) : (
            <>rule → predict </>
          )}
          <TNBadge taken={predicted} long />
        </p>
      )}
      <p className="text-xs text-fog">No table and no learning: the prediction never changes with history.</p>
    </div>
  )
}

function CurrentBranchCard({ v, view }) {
  const b = v.branch
  return (
    <Panel title="Current branch" icon={BrainCircuit} subtitle={view === 'pipeline' ? `Cycle ${v.cycle ?? '—'}` : `Branch ${b?.n ?? '—'} of ${v.total}`}>
      {!b ? (
        <p className="text-sm text-fog">No branch is in flight in this cycle. Step forward to reach the next branch.</p>
      ) : (
        <div className="space-y-4">
          <div>
            <div className="font-mono text-base font-semibold text-mint">{b.text ?? '—'}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-fog">
              <span>
                PC <HexValue value={b.pc} className="text-sage" />
              </span>
              {b.target != null && (
                <span>
                  target <HexValue value={b.target} className="text-sage" />
                </span>
              )}
              {b.n != null && <span>branch #{b.n}</span>}
              {b.stage && <Badge tone="accent">{v.pending ? `in ${b.stage} · waiting for EX` : `resolved in ${b.stage}`}</Badge>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <div className="mb-1 text-[11px] text-fog">Predicted</div>
              <TNBadge taken={v.predicted} long />
            </div>
            <ArrowRight className="mt-4 size-4 text-fog" aria-hidden />
            <div>
              <div className="mb-1 text-[11px] text-fog">Actual</div>
              <TNBadge taken={v.actual} long />
            </div>
            <div className="ml-auto">
              <div className="mb-1 text-[11px] text-fog">Result</div>
              {v.pending ? <Badge>pending</Badge> : <ResultBadge correct={v.correct} />}
            </div>
          </div>
          {v.correct === false && (
            <p className="flex items-center gap-2 rounded-lg bg-wrong/10 px-3 py-2 text-xs text-wrong ring-1 ring-inset ring-wrong/30">
              <AlertTriangle className="size-3.5" aria-hidden />
              Mispredicted: the wrong-path instructions are flushed (2-cycle penalty when resolved in EX).
            </p>
          )}
        </div>
      )}
    </Panel>
  )
}

export default function Predictor() {
  const s = useSim(
    useShallow((st) => ({
      mode: st.mode,
      hasRun: Boolean(st.runResult?.results?.length),
      hasPipe: Boolean(st.pipelineResult?.snapshots?.length),
      traceLen: st.runResult?.trace?.length ?? 0,
      results: st.runResult?.results ?? EMPTY,
      currentBranch: st.currentBranch,
      configPredictor: st.config.predictor,
      counterBits: st.config.counterBits,
      historyBits: st.config.historyBits,
      status: st.status,
      lastError: st.lastError,
      busy: st.busy,
    })),
  )
  const actions = useSim(
    useShallow((st) => ({ setCurrentBranch: st.setCurrentBranch, setMode: st.setMode, runTrace: st.runTrace, runPipeline: st.runPipeline })),
  )
  const [pref, setPref] = useState(null)
  const [selPred, setSelPred] = useState(null)

  const available = { trace: s.hasRun, pipeline: s.hasPipe }
  const view = pref && available[pref] ? pref : available[s.mode] ? s.mode : s.hasPipe ? 'pipeline' : s.hasRun ? 'trace' : null
  const selected = s.results.some((r) => r.predictor === selPred)
    ? selPred
    : s.results.some((r) => r.predictor === s.configPredictor)
      ? s.configPredictor
      : s.results[0]?.predictor ?? null
  const v = usePredictorView(view, selected)

  const pickView = (next) => {
    setPref(next)
    if (next === 'pipeline') actions.setMode('pipeline')
  }

  const header = (
    <PageHeader
      title="Predictor"
      description="Watch the predictor's tables and state machine change, branch by branch."
      actions={
        <Segmented
          ariaLabel="Data source"
          size="md"
          value={view}
          onChange={pickView}
          options={[
            { value: 'trace', label: 'Trace replay', disabled: !s.hasRun, title: s.hasRun ? 'Replay every predictor on the branch trace' : 'Run in Trace mode first' },
            { value: 'pipeline', label: 'Pipeline live', disabled: !s.hasPipe, title: s.hasPipe ? 'Predictor state at the current cycle' : 'Run in Pipeline mode first' },
          ]}
        />
      }
    />
  )

  if (!view) {
    return (
      <>
        {header}
        <Panel>
          <EmptyState
            icon={s.status === 'error' ? AlertTriangle : BrainCircuit}
            title={s.status === 'error' && s.lastError ? 'The last run failed' : 'No predictor data yet'}
            message={s.status === 'error' && s.lastError ? s.lastError.message : 'Run in Trace mode to replay all predictors, or in Pipeline mode to watch one predictor live.'}
            action={
              <div className="flex gap-2">
                <Button icon={ListOrdered} onClick={actions.runTrace} loading={s.busy === 'run'} disabled={s.busy ? 'Working…' : false}>
                  Run trace
                </Button>
                <Button variant="primary" icon={Rows3} onClick={actions.runPipeline} loading={s.busy === 'pipeline'} disabled={s.busy ? 'Working…' : false}>
                  Run pipeline
                </Button>
              </div>
            }
          />
        </Panel>
      </>
    )
  }

  if (view === 'trace' && s.traceLen === 0) {
    return (
      <>
        {header}
        <Panel>
          <EmptyState icon={BrainCircuit} title="This program has no branches" message="The branch trace is empty, so there is nothing to predict. Try a sample with a loop." />
        </Panel>
      </>
    )
  }

  const predictor = v?.predictor ?? (view === 'pipeline' ? s.configPredictor : selected)
  const bits = counterBitsFor(predictor, s.counterBits)
  const state = v?.state ?? null
  const prevState = v?.prevState ?? null
  const historyBits = state?.historyBits ?? s.historyBits
  const staticPred = isStatic(predictor) || (state && !state.table && !state.localTable)

  // FSM: the counter used now (tournament → the chosen component's entry)
  let fsmTable = state?.table ?? null
  let fsmPrevTable = prevState?.table ?? null
  let fsmIndex = v?.usedIndex ?? null
  let fsmCaption = fsmIndex !== null ? `Entry ${fsmIndex}` : null
  let fsmBits = bits
  if (predictor === 'tournament' && state?.localTable && v?.branch?.pc != null) {
    const idx = tournamentIndexes(v.formulaState?.localTable ? v.formulaState : state, v.branch.pc)
    const comp = state.chosen === 'global' ? 'global' : state.chosen === 'local' ? 'local' : null
    if (comp === 'global') {
      fsmTable = state.globalTable
      fsmPrevTable = prevState?.globalTable
      fsmIndex = idx.global
      fsmBits = TOURNAMENT_GLOBAL_BITS
    } else if (comp === 'local') {
      fsmTable = state.localTable
      fsmPrevTable = prevState?.localTable
      fsmIndex = idx.local
      fsmBits = tournamentLocalBits(bits)
    } else fsmIndex = null
    fsmCaption = comp && fsmIndex !== null ? `${comp} table entry ${fsmIndex}` : null
  }
  const fsmCurrent = fsmTable && fsmIndex !== null ? fsmTable[fsmIndex] ?? null : null
  const fsmPrevious = fsmPrevTable && fsmIndex !== null ? fsmPrevTable[fsmIndex] ?? null : null
  const resolvedNow = v && !v.pending && v.actual !== null

  return (
    <>
      <AnimStyles />
      {header}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {view === 'trace' ? (
          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Predictor">
            {s.results.map((r) => {
              const active = r.predictor === selected
              return (
                <button
                  key={r.predictor}
                  role="radio"
                  aria-checked={active}
                  onClick={() => setSelPred(r.predictor)}
                  className={cx(
                    'inline-flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm ring-1 ring-inset transition-colors',
                    active ? 'bg-moss text-mint ring-sage/60' : 'bg-deep text-fog ring-moss hover:text-mint',
                  )}
                >
                  <span className="size-2 rounded-full" style={{ background: PREDICTOR_COLORS[r.predictor] }} aria-hidden />
                  {predictorLabel(r.predictor)}
                </button>
              )
            })}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm text-fog">
            <span className="size-2 rounded-full" style={{ background: PREDICTOR_COLORS[predictor] }} aria-hidden />
            <span className="text-mint">{predictorLabel(predictor)}</span>
            <span>· cycle {v?.cycle ?? '—'} of {v?.total ?? '—'} · step cycles with the toolbar</span>
          </div>
        )}
        <Legend items={LEGEND} />
      </div>

      {view === 'trace' && (
        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          <Button size="sm" icon={RotateCcw} onClick={() => actions.setCurrentBranch(0)} disabled={s.currentBranch <= 0 ? 'Already at the first branch' : false}>
            Reset
          </Button>
          <Button size="sm" icon={ChevronLeft} onClick={() => actions.setCurrentBranch(s.currentBranch - 1)} disabled={s.currentBranch <= 0 ? 'Already at the first branch' : false}>
            Back
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={ChevronRight}
            onClick={() => actions.setCurrentBranch(s.currentBranch + 1)}
            disabled={s.currentBranch >= s.traceLen - 1 ? 'This is the last branch' : false}
          >
            Next branch
          </Button>
          <Button
            size="sm"
            icon={ChevronsRight}
            onClick={() => actions.setCurrentBranch(s.traceLen - 1)}
            disabled={s.currentBranch >= s.traceLen - 1 ? 'This is the last branch' : false}
          >
            To end
          </Button>
          <span className="ml-2 font-mono text-xs text-sage">
            Branch {s.currentBranch + 1} / {s.traceLen}
          </span>
          {v?.result && (
            <span className="ml-auto text-xs text-fog">
              Overall: <span className="font-mono text-mint">{v.result.correct + v.result.incorrect > 0 ? `${v.result.accuracy}%` : '—'}</span> ({v.result.correct} ✓ / {v.result.incorrect} ✗)
            </span>
          )}
        </div>
      )}

      {!v ? (
        <Panel>
          <EmptyState icon={BrainCircuit} title="No predictor state" message="The selected result has no data for this step." />
        </Panel>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <CurrentBranchCard v={v} view={view} />

          <Panel
            title={staticPred ? 'Rule' : fsmBits === 2 ? '2-bit state machine' : `${fsmBits}-bit counter state machine`}
            subtitle={staticPred ? predictorLabel(predictor) : fsmCaption ? `${fsmCaption}${fsmCurrent !== null ? ` · ${counterLongLabel(fsmCurrent, fsmBits)}` : ''}` : PREDICTOR_DESCRIPTIONS[predictor]}
          >
            {staticPred ? (
              <StaticRule predictor={predictor} branch={v.branch} predicted={v.predicted} />
            ) : fsmCurrent === null ? (
              <>
                <FsmDiagram bits={fsmBits} stepKey={v.stepKey} />
                <p className="mt-2 text-xs text-fog">No entry is in use at this step.</p>
              </>
            ) : (
              <FsmDiagram
                bits={fsmBits}
                current={fsmCurrent}
                previous={resolvedNow ? fsmPrevious : null}
                outcome={resolvedNow ? v.actual : null}
                stepKey={v.stepKey}
              />
            )}
          </Panel>

          {!staticPred && predictor !== 'tournament' && (
            <Panel
              className="xl:col-span-2"
              title="Pattern history table"
              subtitle={`${state?.table?.length ?? '—'} entries · ${bits}-bit counters${v.usedIndex !== null ? ` · entry ${v.usedIndex} used now` : ''}`}
            >
              <PatternTable table={state?.table} bits={bits} usedIndex={v.usedIndex} changed={changedIndexes(prevState?.table, state?.table)} stepKey={v.stepKey} />
            </Panel>
          )}

          {predictor === 'tournament' && !staticPred && (
            <Panel className="xl:col-span-2" title="Tournament tables" subtitle="A selector entry, picked by the global history, decides whether to trust the local or the global predictor.">
              <TournamentView
                state={state}
                prevState={prevState}
                formulaState={v.formulaState}
                pc={v.branch?.pc ?? null}
                bits={bits}
                historyBits={historyBits}
                stepKey={v.stepKey}
              />
            </Panel>
          )}

          {(predictor === 'gshare' || predictor === 'tournament') && state && (
            <Panel className="xl:col-span-2" title="Global history" subtitle="Newest outcome enters on the right (1 = Taken).">
              <div className="grid gap-6 lg:grid-cols-2">
                <GhrView ghr={state.ghr} bits={historyBits} label="GHR after this step" />
                {predictor === 'gshare' && (
                  <GhrView
                    ghr={v.formulaState?.ghr ?? state.ghr}
                    bits={historyBits}
                    pc={v.branch?.pc ?? null}
                    size={v.size}
                    dataIndex={view === 'trace' ? v.usedIndex : null}
                    showFormula
                    label="GHR used for this prediction"
                  />
                )}
              </div>
            </Panel>
          )}

          <Panel className="xl:col-span-2" title="History" subtitle={view === 'trace' ? 'Click a branch to jump to it.' : 'Branches resolved up to this cycle.'}>
            <BranchHistory
              history={v.history}
              predictor={predictor}
              onJump={view === 'trace' ? actions.setCurrentBranch : undefined}
              currentPosition={view === 'trace' ? s.currentBranch : undefined}
            />
          </Panel>
        </div>
      )}
    </>
  )
}
