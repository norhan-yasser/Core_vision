import { useEffect, useRef } from 'react'
import { X, RotateCcw } from 'lucide-react'
import { useSim } from '../store/simStore.js'
import { useUI } from '../store/uiStore.js'
import {
  PREDICTORS,
  predictorLabel,
  usePredictorColors,
  TABLE_PREDICTORS,
  COUNTER_PREDICTORS,
  HISTORY_PREDICTORS,
  INITIAL_STATE_PREDICTORS,
  initialStateOptions,
  initialStateBits,
} from '../lib/predictors.js'
import Button from '../components/Button.jsx'
import { cx } from '../lib/format.js'

function Field({ label, children, htmlFor }) {
  return (
    <div className="py-3.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-mint">
        {label}
      </label>
      <div className="mt-2">{children}</div>
    </div>
  )
}

function ToggleRow({ id, label, checked, onChange }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3.5">
      <span id={`${id}-label`} className="text-sm font-medium text-mint">
        {label}
      </span>
      <span className="flex items-center gap-2.5">
        <span className={cx('w-6 text-right text-sm', checked ? 'text-mint' : 'text-fog')} aria-hidden>
          {checked ? 'On' : 'Off'}
        </span>
        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={`${id}-label`}
          onClick={() => onChange(!checked)}
          className={cx(
            'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full ring-1 ring-inset transition-colors duration-200 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-highlight',
            checked ? 'bg-accent ring-accent' : 'bg-pine ring-moss hover:ring-fog',
          )}
        >
          <span
            aria-hidden
            className={cx(
              'size-[18px] rounded-full shadow-pop transition-transform duration-200 ease-out motion-reduce:transition-none',
              checked ? 'translate-x-[23px] bg-deep' : 'translate-x-[3px] bg-fog',
            )}
          />
        </button>
      </span>
    </div>
  )
}

const selectCls =
  'h-8 w-full rounded-lg bg-pine px-2.5 text-sm text-mint ring-1 ring-inset ring-moss focus:outline-none focus:ring-2 focus:ring-sage'

export default function ConfigDrawer() {
  const PREDICTOR_COLORS = usePredictorColors()
  const open = useUI((s) => s.configOpen)
  const setOpen = useUI((s) => s.setConfigOpen)
  const config = useSim((s) => s.config)
  const setConfig = useSim((s) => s.setConfig)
  const resetConfig = useSim((s) => s.resetConfig)
  const panelRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', esc)
    panelRef.current?.focus()
    return () => document.removeEventListener('keydown', esc)
  }, [open, setOpen])

  if (!open) return null

  const inUse = new Set([config.predictor, ...config.predictors])
  const usesTable = [...inUse].some((p) => TABLE_PREDICTORS.includes(p))
  const usesCounters = [...inUse].some((p) => COUNTER_PREDICTORS.includes(p))
  const usesHistory = [...inUse].some((p) => HISTORY_PREDICTORS.includes(p))
  const usesInitialState = [...inUse].some((p) => INITIAL_STATE_PREDICTORS.includes(p))

  const togglePredictor = (p) => {
    const has = config.predictors.includes(p)
    if (has && config.predictors.length === 1) return
    const next = has ? config.predictors.filter((x) => x !== p) : PREDICTORS.filter((x) => x === p || config.predictors.includes(x))
    setConfig({ predictors: next })
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-labelledby="config-title">
      <div className="absolute inset-0 bg-scrim/70 backdrop-blur-[2px]" onClick={() => setOpen(false)} aria-hidden />
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative flex h-full w-[26rem] max-w-full animate-slide-in flex-col border-l border-moss bg-deep shadow-overlay focus:outline-none"
      >
        <header className="flex items-center justify-between border-b border-moss/60 px-5 py-3.5">
          <h2 id="config-title" className="text-base font-semibold text-mint">
            Configuration
          </h2>
          <Button variant="ghost" iconOnly icon={X} onClick={() => setOpen(false)} tooltip="Close (Esc)" />
        </header>

        <div className="flex-1 divide-y divide-moss/40 overflow-y-auto px-5">
          <Field label="Predictor (pipeline mode)" htmlFor="cfg-predictor">
            <select id="cfg-predictor" className={selectCls} value={config.predictor} onChange={(e) => setConfig({ predictor: e.target.value })}>
              {PREDICTORS.map((p) => (
                <option key={p} value={p}>
                  {predictorLabel(p)}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Predictors (trace & compare)">
            <div className="grid grid-cols-2 gap-1.5">
              {PREDICTORS.map((p) => {
                const checked = config.predictors.includes(p)
                const locked = checked && config.predictors.length === 1
                return (
                  <label
                    key={p}
                    title={locked ? 'At least one predictor must stay selected' : undefined}
                    className={cx(
                      'flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm ring-1 ring-inset',
                      checked ? 'bg-pine text-mint ring-moss' : 'text-fog ring-moss/50 hover:text-mint',
                      locked && 'cursor-not-allowed',
                    )}
                  >
                    <input type="checkbox" checked={checked} disabled={locked} onChange={() => togglePredictor(p)} className="accent-sage" />
                    <span className="size-2 rounded-full" style={{ background: PREDICTOR_COLORS[p] }} aria-hidden />
                    {predictorLabel(p)}
                  </label>
                )
              })}
            </div>
          </Field>

          {usesTable && (
            <Field label="Table size" htmlFor="cfg-size">
              <select id="cfg-size" className={selectCls} value={config.tableSize} onChange={(e) => setConfig({ tableSize: Number(e.target.value) })}>
                {[8, 16, 32, 64].map((n) => (
                  <option key={n} value={n}>
                    {n} entries
                  </option>
                ))}
              </select>
            </Field>
          )}

          {usesCounters && (
            <Field label="Counter bits" htmlFor="cfg-bits">
              <select id="cfg-bits" className={selectCls} value={config.counterBits} onChange={(e) => setConfig({ counterBits: Number(e.target.value) })}>
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n} bit{n > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {usesHistory && (
            <Field label="History bits" htmlFor="cfg-hist">
              <select id="cfg-hist" className={selectCls} value={config.historyBits} onChange={(e) => setConfig({ historyBits: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} bit{n > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {usesInitialState && (
            <Field label="Initial state" htmlFor="cfg-init">
              <select id="cfg-init" className={selectCls} value={config.initialState} onChange={(e) => setConfig({ initialState: Number(e.target.value) })}>
                {initialStateOptions(initialStateBits(config)).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <ToggleRow id="cfg-forwarding" label="Forwarding" checked={config.forwarding} onChange={(on) => setConfig({ forwarding: on })} />

          <Field label="Branch resolution">
            <span className="inline-flex h-8 items-center rounded-lg bg-night px-3 font-mono text-sm text-sage ring-1 ring-inset ring-moss">
              {config.branchResolution}
            </span>
          </Field>
        </div>

        <footer className="flex items-center justify-between border-t border-moss/60 px-5 py-3">
          <Button variant="ghost" icon={RotateCcw} onClick={resetConfig}>
            Defaults
          </Button>
          <Button variant="primary" onClick={() => setOpen(false)}>
            Done
          </Button>
        </footer>
      </div>
    </div>
  )
}
