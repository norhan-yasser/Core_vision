import Badge from '../../components/Badge.jsx'
import PatternTable from './PatternTable.jsx'
import { changedIndexes } from './usePredictorView.js'
import { cx } from '../../lib/format.js'
import { tournamentIndexes, tournamentLocalBits, TOURNAMENT_GLOBAL_BITS } from '../../lib/predictors.js'

// Selector entries choose a component, not a direction → neutral tones (not orange/blue).
const selectorTone = (v) => (v >= 2 ? 'border-mint/50 bg-moss text-mint' : 'border-moss bg-pine text-sage')

/**
 * Tournament predictor: local table, global table and selector side by side, plus the local
 * history table. Used entries follow the backend's indexing:
 *   h = (PC >> 2) mod localHistory.length   → localHistory[h]
 *   local  = localTable[localHistory[h] mod localTable.length]   (counterBits + 1 bits)
 *   g = GHR mod globalTable.length          → globalTable[g], selector[g]   (2 bits)
 */
export default function TournamentView({ state, prevState, formulaState, pc, bits, historyBits, stepKey }) {
  if (!state?.localTable || !state?.globalTable || !state?.selector) {
    return <p className="text-sm text-fog">The tournament state is incomplete in the data.</p>
  }
  const fs = formulaState?.localTable ? formulaState : state
  const { history: hi, local: li, global: gi } = tournamentIndexes(fs, pc)
  const localBits = tournamentLocalBits(bits)
  const chosen = state.chosen ?? null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-fog">Component used for the last resolved branch:</span>
        {chosen ? <Badge tone="accent">{chosen}</Badge> : <Badge>—</Badge>}
        {(hi !== null || gi !== null) && (
          <span className="font-mono text-[11px] text-fog">
            {hi !== null && `h = (PC>>2) mod ${state.localHistory.length} = ${hi}`}
            {li !== null && ` · local idx = localHistory[${hi}] mod ${state.localTable.length} = ${li}`}
            {gi !== null && ` · global/selector idx = GHR mod ${state.globalTable.length} = ${gi}`}
          </span>
        )}
      </div>
      <div className="grid gap-4 2xl:grid-cols-3">
        <div className={cx('rounded-lg p-2.5 ring-1 ring-inset', chosen === 'local' ? 'ring-sage/60' : 'ring-moss/60')}>
          <PatternTable
            compact
            title={`Local table · ${localBits}-bit`}
            table={state.localTable}
            bits={localBits}
            usedIndex={li}
            changed={changedIndexes(prevState?.localTable, state.localTable)}
            stepKey={stepKey}
          />
        </div>
        <div className={cx('rounded-lg p-2.5 ring-1 ring-inset', chosen === 'global' ? 'ring-sage/60' : 'ring-moss/60')}>
          <PatternTable
            compact
            title={`Global table · ${TOURNAMENT_GLOBAL_BITS}-bit`}
            table={state.globalTable}
            bits={TOURNAMENT_GLOBAL_BITS}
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
                    k === gi && 'outline-2 outline-offset-1 outline-highlight',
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
                    k === hi && 'outline-2 outline-offset-1 outline-highlight',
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
