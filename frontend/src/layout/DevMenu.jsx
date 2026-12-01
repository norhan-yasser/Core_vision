import { useEffect, useRef, useState } from 'react'
import { FlaskConical } from 'lucide-react'
import { getMockFlags, setMockFlag, mockInfo } from '../api/client.js'
import { useSim } from '../store/simStore.js'
import { cx } from '../lib/format.js'

/** Mock-mode developer menu: force the COMPILE_ERROR mock and see which scenario answers. */
export default function DevMenu() {
  const [open, setOpen] = useState(false)
  const [flags, setFlags] = useState(getMockFlags)
  const ref = useRef(null)
  const source = useSim((s) => s.source)
  const info = mockInfo(source)

  useEffect(() => {
    if (!open) return
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const toggle = (key) => {
    setMockFlag(key, !flags[key])
    setFlags(getMockFlags())
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cx(
          'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-mono text-[11px] font-semibold ring-1 ring-inset',
          flags.forceError ? 'bg-wrong/15 text-wrong ring-wrong/50' : 'bg-stall/10 text-stall ring-stall/40',
        )}
      >
        <FlaskConical className="size-3.5" aria-hidden />
        MOCK
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1.5 w-80 animate-fade-in rounded-xl border border-moss bg-night p-3 text-sm shadow-2xl">
          <h3 className="font-semibold text-mint">Developer menu</h3>
          <p className="mt-1 text-xs text-fog">
            <code className="font-mono text-sage">VITE_USE_MOCK=true</code>: every API call is answered from <code className="font-mono text-sage">src/mocks/</code> after 300 ms.
          </p>
          <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg p-2 hover:bg-pine">
            <input type="checkbox" checked={flags.forceError} onChange={() => toggle('forceError')} className="mt-0.5 accent-wrong" />
            <span>
              <span className="block text-mint">Force compile error</span>
              <span className="block text-xs text-fog">Every call returns error.json (COMPILE_ERROR on line 3).</span>
            </span>
          </label>
          {info && (
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-deep p-2.5 text-xs">
              <dt className="text-fog">Scenario</dt>
              <dd className="text-mint">
                {info.scenarioName} {!info.matched && <span className="text-stall">(fallback: program is not a sample)</span>}
              </dd>
              <dt className="text-fog">Mock config</dt>
              <dd className="font-mono text-sage">
                size {info.generatedWith.tableSize} · {info.generatedWith.counterBits}-bit · hist {info.generatedWith.historyBits} · init {info.generatedWith.initialState} · fwd {info.generatedWith.forwarding ? 'on' : 'off'}
              </dd>
            </dl>
          )}
        </div>
      )}
    </div>
  )
}
