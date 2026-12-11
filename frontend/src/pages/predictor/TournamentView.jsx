import Badge from '../../components/Badge.jsx'
import PatternTable from './PatternTable.jsx'
import { changedIndexes } from './usePredictorView.js'
import { cx } from '../../lib/format.js'

// Selector entries choose a component, not a direction → neutral tones (not orange/blue).
const selectorTone = (v) => (v >= 2 ? 'border-mint/50 bg-moss text-mint' : 'border-moss bg-pine text-sage')

/**
 * Tournament predictor: local table, global table and selector side by side, plus the local
 * history table. Used entries follow the documented indexing:
 *   i = (PC >> 2) mod size   → selector[i], localHistory[i]
 *   local  = localTable[localHistory[i] mod size]
 *   global = globalTable[GHR mod size]
 */
export default function TournamentView({ state, prevState, formulaState, pc, bits, historyBits, stepKey }) {
  if (!state?.localTable || !state?.globalTable || !state?.selector) {
    return <p className="text-sm text-fog">The tournament state is incomplete in the data.</p>
  }
  const size = state.localTable.length
  const fs = formulaState ?? state
  const i = pc !== null && pc !== undefined ? (pc >>> 2) % size : null
  const li = i !== null && fs.localHistory ? fs.localHistory[i] % size : null
  const gi = i !== null && fs.ghr !== undefined ? fs.ghr % size : null
  const chosen = state.chosen ?? null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-fog">Component used for the last resolved branch:</span>
        {chosen ? <Badge tone="accent">{chosen}</Badge> : <Badge>—</Badge>}
        {i !== null && (
          <span className="font-mono text-[11px] text-fog">
            i = (PC&gt;&gt;2) mod {size} = {i}
            {li !== null && ` · local idx = localHistory[${i}] mod ${size} = ${li}`}
            {gi !== null && ` · global idx = GHR mod ${size} = ${gi}`}
          </span>
        )}
      </div>
      <div className="grid gap-4 2xl:grid-cols-3">
        <div className={cx('rounded-lg p-2.5 ring-1 ring-inset', chosen === 'local' ? 'ring-sage/60' : 'ring-moss/60')}>
          <PatternTable
            compact
            title="Local table"
            table={state.localTable}
            bits={bits}
            usedIndex={li}
            changed={changedIndexes(prevState?.localTable, state.localTable)}
            stepKey={stepKey}
          />
        </div>
        <div className={cx('rounded-lg p-2.5 ring-1 ring-inset', chosen === 'global' ? 'ring-sage/60' : 'ring-moss/60')}>
          <PatternTable
            compact
            title="Global table"
            table={state.globalTable}
            bits={bits}
            usedIndex={gi}
            changed={changedIndexes(prevState?.globalTable, state.globalTable)}
            stepKey={stepKey}
          />
        </div>
        <div className="rounded-lg p-2.5 ring-1 ring-inset ring-moss/60">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-sage">Selector (L = local, G = global)</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-1.5">
            {state.selector.map((v, k) => {
              const changed = prevState?.selector && prevState.selector[k] !== v
              return (
                <div
                  key={changed ? `${k}-${stepKey}` : k}
                  title={`Selector ${k}: ${v} → prefers ${v >= 2 ? 'global' : 'local'}`}
                  className={cx(
                    'flex flex-col items-center rounded-md border py-1',
                    selectorTone(v),
                    k === i && 'outline-2 outline-offset-1 outline-highlight',
                    changed && 'cv-pulse',
                  )}
                >
                  <span className="font-mono text-[10px] leading-none text-fog">{k}</span>
                  <span className="mt-0.5 font-mono text-[11px] font-semibold leading-none">
                    {v >= 2 ? 'G' : 'L'}
                    {v}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {Array.isArray(state.localHistory) && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-sage">Local history (per branch, {historyBits} bits)</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-1.5">
            {state.localHistory.map((h, k) => {
              const changed = prevState?.localHistory && prevState.localHistory[k] !== h
              return (
                <div
                  key={changed ? `${k}-${stepKey}` : k}
                  className={cx(
                    'flex items-center justify-between rounded-md bg-pine px-2 py-1 font-mono text-[11px] ring-1 ring-inset ring-moss',
                    k === i && 'outline-2 outline-offset-1 outline-highlight',
                    changed && 'cv-pulse',
                  )}
                >
                  <span className="text-fog">{k}</span>
                  <span className="text-mint">{h.toString(2).padStart(historyBits, '0')}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
