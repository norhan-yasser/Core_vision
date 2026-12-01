import { useState } from 'react'
import { AlertCircle, CheckCircle2, CircleDashed, Loader2, BookOpen } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Segmented from '../components/Segmented.jsx'
import Legend from '../components/Legend.jsx'
import MipsEditor from './editor/MipsEditor.jsx'
import AssembledView from './editor/AssembledView.jsx'
import { jumpToLine } from './editor/extensions.js'
import { SYNTAX } from './editor/mipsLanguage.js'
import { findSample } from './editor/sampleMatch.js'
import { cx } from '../lib/format.js'

function CompileState() {
  const busy = useSim((s) => s.busy)
  const compileResult = useSim((s) => s.compileResult)
  const status = useSim((s) => s.status)
  const errors = useSim((s) => s.errors)
  if (busy === 'compile')
    return (
      <span className="flex items-center gap-1.5 text-xs text-sage">
        <Loader2 className="size-3.5 animate-spin" aria-hidden /> Compiling…
      </span>
    )
  if (compileResult) {
    const n = compileResult.stats?.instructions ?? compileResult.instructions?.length
    const labels = compileResult.stats?.labels
    return (
      <span className="flex items-center gap-1.5 text-xs text-sage">
        <CheckCircle2 className="size-3.5 text-sage" aria-hidden />
        Compiled · <span className="font-mono text-mint">{n ?? '—'}</span> instructions
        {labels != null && (
          <>
            · <span className="font-mono text-mint">{labels}</span> labels
          </>
        )}
      </span>
    )
  }
  if (status === 'error' && errors.length)
    return (
      <span className="flex items-center gap-1.5 text-xs text-wrong">
        <AlertCircle className="size-3.5" aria-hidden /> {errors.length} error{errors.length > 1 ? 's' : ''}
      </span>
    )
  return (
    <span className="flex items-center gap-1.5 text-xs text-fog">
      <CircleDashed className="size-3.5" aria-hidden /> Not compiled
    </span>
  )
}

function SamplePicker() {
  const samples = useSim((s) => s.samples)
  const source = useSim((s) => s.source)
  const loadSample = useSim((s) => s.loadSample)
  const current = findSample(samples, source)
  return (
    <label className="flex items-center gap-2 text-xs text-fog">
      Sample
      <select
        value={current?.id ?? ''}
        onChange={(e) => e.target.value && loadSample(e.target.value)}
        className="h-8 min-w-48 rounded-lg bg-pine px-2.5 text-sm text-mint ring-1 ring-inset ring-moss focus:outline-none focus:ring-2 focus:ring-sage"
        aria-label="Load a sample program"
      >
        <option value="">{samples.length ? 'Custom program' : 'Loading samples…'}</option>
        {samples.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  )
}

function ProblemsPanel({ view }) {
  const errors = useSim((s) => s.errors)
  const status = useSim((s) => s.status)
  const lastError = useSim((s) => s.lastError)
  const generalError = status === 'error' && !errors.length && lastError ? lastError : null
  const count = errors.length + (generalError ? 1 : 0)
  return (
    <Panel title="Problems" subtitle={count ? `${count} problem${count > 1 ? 's' : ''}` : 'No problems'} icon={AlertCircle} flush>
      {count === 0 ? (
        <p className="px-4 py-3 text-sm text-fog">Compile errors appear here with their line numbers. Click one to jump to it.</p>
      ) : (
        <ul className="max-h-72 divide-y divide-moss/30 overflow-y-auto">
          {generalError && (
            <li className="px-4 py-2.5 text-sm">
              <span className="font-mono text-[11px] text-wrong">{generalError.code}</span>
              <p className="text-mint">{generalError.message}</p>
            </li>
          )}
          {errors.map((err, k) => (
            <li key={`${err.line}-${k}`}>
              <button
                type="button"
                onClick={() => jumpToLine(view, err.line)}
                className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left hover:bg-pine"
              >
                <span className="mt-0.5 shrink-0 rounded bg-wrong/15 px-1.5 font-mono text-[11px] font-semibold text-wrong ring-1 ring-inset ring-wrong/40">
                  L{err.line}
                </span>
                <span className="text-sm text-mint">{err.message}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function SampleInfo() {
  const samples = useSim((s) => s.samples)
  const source = useSim((s) => s.source)
  const sample = findSample(samples, source)
  if (!sample) return null
  return (
    <Panel title={sample.name} subtitle="Sample program" icon={BookOpen}>
      <p className="text-sm text-sage">{sample.description}</p>
    </Panel>
  )
}

const SYNTAX_ROWS = [
  { sample: 'addi', color: SYNTAX.opcode, cls: 'font-semibold', label: 'opcode' },
  { sample: 'li', color: SYNTAX.pseudo, cls: 'font-semibold italic', label: 'pseudo-instruction (expanded)' },
  { sample: '$t0', color: SYNTAX.register, cls: '', label: 'register' },
  { sample: 'LOOP:', color: SYNTAX.label, cls: 'font-bold', label: 'label' },
  { sample: '-4 · 0x10', color: SYNTAX.number, cls: '', label: 'immediate' },
  { sample: '.data', color: SYNTAX.directive, cls: '', label: 'directive' },
  { sample: '# note', color: SYNTAX.comment, cls: 'italic', label: 'comment' },
]

function SyntaxHelp() {
  return (
    <Panel title="Syntax">
      <ul className="space-y-1.5 font-mono text-xs">
        {SYNTAX_ROWS.map((r) => (
          <li key={r.label}>
            <span className={r.cls} style={{ color: r.color }}>
              {r.sample}
            </span>{' '}
            <span className="font-sans text-fog">{r.label}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

export default function Editor() {
  const [tab, setTab] = useState('source')
  const [view, setView] = useState(null)
  const hasPipeline = useSim((s) => Boolean(s.pipelineResult))
  const errorCount = useSim((s) => s.errors.length)

  return (
    <>
      <PageHeader title="Editor" description="Write MIPS assembly or start from a sample. Compile checks the code and shows the real instructions it assembles to.">
        <SamplePicker />
      </PageHeader>

      <div className="mb-3 flex flex-wrap items-center gap-4">
        <Segmented
          ariaLabel="Editor view"
          size="md"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'source', label: 'Source' },
            { value: 'assembled', label: 'Assembled' },
          ]}
        />
        <CompileState />
        {tab === 'source' && (hasPipeline || errorCount > 0) && (
          <Legend
            className="ml-auto"
            items={[
              ...(hasPipeline ? [{ label: 'Stage this cycle', swatch: 'bg-sage/25 ring-1 ring-inset ring-sage' }, 'flush'] : []),
              ...(errorCount ? [{ label: 'Compile error', swatch: 'bg-wrong' }] : []),
              { label: 'Hovered instruction', swatch: 'ring-2 ring-inset ring-highlight' },
            ]}
          />
        )}
      </div>

      {tab === 'source' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div className={cx('h-[calc(100vh-15.5rem)] min-h-[420px] overflow-hidden rounded-xl border border-moss/60 bg-deep')}>
            <MipsEditor onView={setView} />
          </div>
          <div className="flex flex-col gap-4">
            <ProblemsPanel view={view} />
            <SampleInfo />
            <SyntaxHelp />
          </div>
        </div>
      ) : (
        <AssembledView />
      )}
    </>
  )
}
