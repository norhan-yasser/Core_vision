import { useMemo } from 'react'
import { BarChart3, Sparkles, AlertTriangle, Grid3x3, TrendingUp, Table2, Target, Timer, Gauge, Layers } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useSim } from '../store/simStore.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Legend from '../components/Legend.jsx'
import EmptyState from '../components/EmptyState.jsx'
import Button from '../components/Button.jsx'
import { PREDICTORS, PREDICTOR_COLORS, predictorLabel } from '../lib/predictors.js'
import { num, cx } from '../lib/format.js'
import { buildRows, summarySentence } from './compare/compareData.js'
import RankedBarChart from './compare/RankedBarChart.jsx'
import StallFlushChart from './compare/StallFlushChart.jsx'
import MissHeatmap from './compare/MissHeatmap.jsx'
import CumulativeAccuracyChart from './compare/CumulativeAccuracyChart.jsx'
import CompareTable from './compare/CompareTable.jsx'

const EMPTY = []

function ChartPanel({ title, subtitle, icon, children, missing }) {
  return (
    <Panel title={title} subtitle={subtitle} icon={icon}>
      {children ?? <p className="py-6 text-center text-sm text-fog">{missing}</p>}
    </Panel>
  )
}

function Controls() {
  const s = useSim(
    useShallow((st) => ({
      source: st.source,
      samples: st.samples ?? EMPTY,
      predictors: st.config.predictors,
      busy: st.busy,
      setConfig: st.setConfig,
      loadSample: st.loadSample,
      comparePipeline: st.comparePipeline,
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

        <Button
          variant="primary"
          icon={BarChart3}
          onClick={s.comparePipeline}
          loading={s.busy === 'compare'}
          disabled={s.busy ? 'Working…' : !s.source.trim() ? 'The editor is empty: pick a sample or write a program' : false}
          tooltip="Runs POST /api/run (accuracy) and POST /api/pipeline/compare (cycles)"
        >
          Compare
        </Button>
      </div>
    </Panel>
  )
}

export default function Compare() {
  const s = useSim(
    useShallow((st) => ({
      runResult: st.runResult,
      compareResult: st.compareResult,
      configured: st.config.predictor,
      status: st.status,
      lastError: st.lastError,
      busy: st.busy,
      comparePipeline: st.comparePipeline,
    })),
  )
  const rows = useMemo(() => buildRows(s.runResult, s.compareResult), [s.runResult, s.compareResult])
  const sentence = useMemo(() => summarySentence(rows, s.compareResult, s.runResult, s.configured), [rows, s.compareResult, s.runResult, s.configured])
  const hasAny = Boolean(s.runResult || s.compareResult)
  const noBranches = s.runResult && !(s.runResult.trace?.length > 0)
  const has = (key) => rows.some((r) => r[key] !== null)

  return (
    <>
      <PageHeader
        title="Compare"
        description="Every predictor on the same program: accuracy on the branch trace and real cycles on the pipeline."
        actions={<Legend items={['correct', 'wrong', 'taken', 'nottaken', 'stall', { label: 'Flushed', swatch: 'bg-wrong' }]} />}
      />
      <Controls />

      {!hasAny ? (
        <Panel>
          <EmptyState
            icon={s.status === 'error' ? AlertTriangle : BarChart3}
            title={s.status === 'error' && s.lastError ? 'The last request failed' : 'Nothing compared yet'}
            message={s.status === 'error' && s.lastError ? s.lastError.message : 'Choose a program and predictors, then press Compare.'}
            action={
              <Button variant="primary" icon={BarChart3} onClick={s.comparePipeline} loading={s.busy === 'compare'} disabled={s.busy ? 'Working…' : false}>
                Compare
              </Button>
            }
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
            <ChartPanel title="Accuracy" subtitle="% of branches predicted correctly · higher is better" icon={Target} missing={noBranches ? 'No branches in this program, so accuracy is undefined.' : 'Needs the /api/run result.'}>
              {has('accuracy') ? <RankedBarChart rows={rows} dataKey="accuracy" better="high" domain={[0, 100]} format={(v) => `${num(v)}%`} name="Accuracy" /> : null}
            </ChartPanel>
            <ChartPanel title="CPI" subtitle="Cycles per instruction · lower is better" icon={Gauge} missing="Needs the /api/pipeline/compare result.">
              {has('CPI') ? <RankedBarChart rows={rows} dataKey="CPI" better="low" format={(v) => num(v)} name="CPI" /> : null}
            </ChartPanel>
            <ChartPanel title="Total cycles" subtitle="Lower is better" icon={Timer} missing="Needs the /api/pipeline/compare result.">
              {has('cycles') ? <RankedBarChart rows={rows} dataKey="cycles" better="low" format={(v) => num(v, 0)} name="Cycles" /> : null}
            </ChartPanel>
            <ChartPanel title="Stall vs flush" subtitle="Lost slots: stall cycles + flushed wrong-path instructions" icon={Layers} missing="Needs the /api/pipeline/compare result.">
              {has('stalls') || has('flushed') ? <StallFlushChart rows={rows} /> : null}
            </ChartPanel>
          </div>

          <Panel title="Miss heatmap" subtitle="Where each predictor fails: one column per dynamic branch, in execution order" icon={Grid3x3}>
            {s.runResult ? <MissHeatmap runResult={s.runResult} /> : <p className="py-4 text-center text-sm text-fog">Needs the /api/run result.</p>}
          </Panel>

          <Panel title="Cumulative accuracy" subtitle="Running accuracy after each branch" icon={TrendingUp}>
            {s.runResult ? <CumulativeAccuracyChart runResult={s.runResult} /> : <p className="py-4 text-center text-sm text-fog">Needs the /api/run result.</p>}
          </Panel>

          <Panel title="All numbers" subtitle="Sorted by total cycles (or accuracy when cycles are missing)" icon={Table2}>
            <CompareTable rows={rows} cycleWinner={s.compareResult?.winner ?? null} accuracyWinner={noBranches ? null : s.runResult?.winner ?? null} />
          </Panel>
        </div>
      )}
    </>
  )
}
