import { useMemo } from 'react'
import { useSim } from '../store/simStore.js'
import { selectSnapshot, selectStep } from '../store/selectors.js'
import { useUI } from '../store/uiStore.js'
import { REG_NAMES } from '../lib/mips.js'
import { word, cx } from '../lib/format.js'
import Segmented from '../components/Segmented.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { Binary } from 'lucide-react'

export default function Registers() {
  const mode = useSim((s) => s.mode)
  const snap = useSim(selectSnapshot)
  const step = useSim(selectStep)
  const tick = useSim((s) => (s.mode === 'pipeline' ? s.currentCycle : s.currentStep))
  const base = useUI((s) => s.registerBase)
  const setBase = useUI((s) => s.setRegisterBase)
  const pipelineResult = useSim((s) => s.pipelineResult)
  const runResult = useSim((s) => s.runResult)

  const written = useMemo(() => {
    const out = new Set()
    if (mode === 'pipeline') {
      for (const s of pipelineResult?.snapshots ?? []) for (const r of s.changedRegisters ?? []) out.add(r)
    } else {
      for (const s of runResult?.execution?.steps ?? []) if (s.changedRegister) out.add(s.changedRegister)
    }
    return out
  }, [mode, pipelineResult, runResult])

  const regs = mode === 'pipeline' ? snap?.registers : step?.registers
  const changed = new Set(mode === 'pipeline' ? snap?.changedRegisters ?? [] : step?.changedRegister ? [step.changedRegister] : [])
  const shown = regs ? REG_NAMES.map((name, i) => ({ name, i })).filter(({ name }) => name !== '$zero' && (written.has(name) || regs[name])) : []

  return (
    <section className="flex min-h-0 flex-[3] flex-col">
      <header className="flex items-center justify-between px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-sage">Registers</h2>
        <Segmented
          ariaLabel="Number base"
          value={base}
          onChange={setBase}
          options={[
            { value: 'dec', label: 'Dec' },
            { value: 'hex', label: 'Hex' },
          ]}
        />
      </header>
      {!regs ? (
        <EmptyState compact icon={Binary} title="No register values" message="Run a program to see the register file." />
      ) : !shown.length ? (
        <p className="px-3 py-2 text-xs text-fog">The program has not written any register yet.</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          <table className="w-full font-mono text-xs">
            <thead className="sr-only">
              <tr>
                <th>Name</th>
                <th>Number</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ name, i }) => {
                const isChanged = changed.has(name)
                const value = regs[name]
                return (
                  <tr
                    key={isChanged ? `${name}-${tick}` : name}
                    className={cx('rounded', isChanged && 'animate-glow')}
                  >
                    <td className={cx('rounded-l py-[3px] pl-2', isChanged ? 'text-changed' : value ? 'text-mint' : 'text-sage')}>{name}</td>
                    <td className="py-[3px] text-fog">${i}</td>
                    <td className={cx('rounded-r py-[3px] pr-2 text-right tabular', isChanged ? 'text-changed' : value ? 'text-mint' : 'text-fog')}>
                      {value === undefined ? '—' : word(value, base)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
