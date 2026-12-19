import { useMemo } from 'react'
import { BarChart3, Sparkles, AlertTriangle, Grid3x3, Table2, Target, Timer, Gauge, Layers } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useSim } from '../store/simStore.js'
import { selectFailure } from '../store/selectors.js'
import RunButton from '../components/RunButton.jsx'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { PREDICTORS, usePredictorColors, predictorLabel } from '../lib/predictors.js'
import { num, cx } from '../lib/format.js'
import { buildRows, summarySentence } from './compare/compareData.js'
import RankedBarChart from './compare/RankedBarChart.jsx'
import StallFlushChart from './compare/StallFlushChart.jsx'
import MissHeatmap from './compare/MissHeatmap.jsx'
import CompareTable from './compare/CompareTable.jsx'

const EMPTY = []

function ChartPanel({ title, icon, children, missing }) {
  return (
    <Panel title={title} icon={icon}>
      {children ?? <p className="py-6 text-center text-sm text-fog">{missing}</p>}
    </Panel>
  )
}

function Controls() {
  const PREDICTOR_COLORS = usePredictorColors()
  const s = useSim(
    useShallow((st) => ({
      source: st.source,
      samples: st.samples ?? EMPTY,
      predictors: st.config.predictors,
      setConfig: st.setConfig,
      loadSample: st.loadSample,
    })),
  )
  const matched = s.samples.find((x) => x.source.trim() === s.source.trim())

  const toggle = (p) => {
    const has = s.predictors.includes(p)
    if (has && s.predictors.length === 1) return
    s.setConfig({ predictors: has ? s.predictors.filter((x) => x !== p) : PREDICTORS.filter((x) => x === p || s.predictors.includes(x)) })
  }

  return (
    <Panel className="mb-4">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-fog">Program</span>
          <select
            value={matched?.id ?? ''}
            onChange={(e) => e.target.value && s.loadSample(e.target.value)}
            className="h-8 w-56 rounded-lg bg-pine px-2.5 text-sm text-mint ring-1 ring-inset ring-moss focus:outline-none focus:ring-2 focus:ring-sage"
          >
            <option value="">{matched ? 'Current program' : s.source.trim() ? 'Current program (editor)' : 'Current program (empty)'}</option>
            {s.samples.map((x) => (
              <option key={x.id} value={x.id}>
                Sample: {x.name}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="min-w-0 flex-1">
          <legend className="mb-1.5 text-xs font-medium text-fog">Predictors (at least one)</legend>
          <div className="flex flex-wrap gap-1.5">
            {PREDICTORS.map((p) => {
              const checked = s.predictors.includes(p)
              const locked = checked && s.predictors.length === 1
              return (
                <label
                  key={p}
                  title={locked ? 'At least one predictor must stay selected' : undefined}
                  className={cx(
                    'flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-sm ring-1 ring-inset',
                    checked ? 'bg-pine text-mint ring-moss' : 'text-fog ring-moss/50 hover:text-mint',
                    locked && 'cursor-not-allowed',
                  )}
                >
                  <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggle(p)} className="accent-sage" />
                  <span className="size-2 rounded-full" style={{ background: PREDICTOR_COLORS[p] }} aria-hidden />
                  {predictorLabel(p)}
                </label>
              )
            })}
          </div>
        </fieldset>

      </div>
    </Panel>
  )
}

export default function Compare() {
  const colors = usePredictorColors()
  const s = useSim(
    useShallow((st) => ({
      runResult: st.runResult,
      compareResult: st.compareResult,
      configured: st.config.predictor,
      busy: st.busy,
    })),
  )
  const traceFailure = useSim(selectFailure('trace'))
  const compareFailure = useSim(selectFailure('compare'))
  const failure = traceFailure && compareFailure ? traceFailure : null
  const waiting = s.busy === 'run' ? 'Running…' : 'Press Run.'
  const traceMissing = traceFailure ? traceFailure.message : waiting
  const compareMissing = compareFailure ? compareFailure.message : waiting
  const rows = useMemo(() => buildRows(s.runResult, s.compareResult, colors), [s.runResult, s.compareResult, colors])
  const sentence = useMemo(() => summarySentence(rows, s.compareResult, s.runResult, s.configured), [rows, s.compareResult, s.runResult, s.configured])
  const hasAny = Boolean(s.runResult || s.compareResult)
  const noBranches = s.runResult && !(s.runResult.trace?.length > 0)
  const has = (key) => rows.some((r) => r[key] !== null)

  return (
    <>
      <PageHeader
        title="Compare"
        actions={<Legend items={['correct', 'wrong', 'taken', 'nottaken', 'stall', { label: 'Flushed', swatch: 'bg-wrong' }]} />}
      />
      <Controls />

      {!hasAny ? (
        <Panel>
          <EmptyState
            icon={failure ? AlertTriangle : BarChart3}
            title={failure ? 'The last run failed' : 'Nothing compared yet'}
            message={failure ? failure.message : 'Choose a program and predictors, then press Run.'}
            action={<RunButton />}
          />
        </Panel>
      ) : (
        <div className="space-y-4">
          {sentence && (
            <div className="flex items-start gap-3 rounded-xl border border-sage/40 bg-moss/30 px-4 py-3">
              <Sparkles className="mt-0.5 size-4 shrink-0 text-sage" aria-hidden />
              <p className="text-sm text-mint">{sentence}</p>
            </div>
          )}

          <div className="grid gap-4 xl:grid-cols-2">
            <ChartPanel title="Accuracy" icon={Target} missing={noBranches ? 'No branches in this program, so accuracy is undefined.' : traceMissing}>
              {has('accuracy') ? <RankedBarChart rows={rows} dataKey="accuracy" better="high" domain={[0, 100]} format={(v) => `${num(v)}%`} name="Accuracy" /> : null}
            </ChartPanel>
            <ChartPanel title="CPI" icon={Gauge} missing={compareMissing}>
              {has('CPI') ? <RankedBarChart rows={rows} dataKey="CPI" better="low" format={(v) => num(v)} name="CPI" /> : null}
            </ChartPanel>
            <ChartPanel title="Total cycles" icon={Timer} missing={compareMissing}>
              {has('cycles') ? <RankedBarChart rows={rows} dataKey="cycles" better="low" format={(v) => num(v, 0)} name="Cycles" /> : null}
            </ChartPanel>
            <ChartPanel title="Stall vs flush" icon={Layers} missing={compareMissing}>
              {has('stalls') || has('flushed') ? <StallFlushChart rows={rows} /> : null}
            </ChartPanel>
          </div>

          <Panel title="Miss heatmap" icon={Grid3x3}>
            {s.runResult ? <MissHeatmap runResult={s.runResult} /> : <p className="py-4 text-center text-sm text-fog">{traceMissing}</p>}
          </Panel>

          <Panel title="All numbers" icon={Table2}>
            <CompareTable rows={rows} cycleWinner={s.compareResult?.winner ?? null} accuracyWinner={noBranches ? null : s.runResult?.winner ?? null} />
          </Panel>
        </div>
      )}
    </>
  )
}
