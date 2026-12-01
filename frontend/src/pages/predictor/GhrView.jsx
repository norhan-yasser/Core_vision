import { hex, cx } from '../../lib/format.js'

const hx = (v) => '0x' + (v >>> 0).toString(16).toUpperCase()

/**
 * Global history register as squares (oldest left, newest right) and — for GShare — the index
 * formula with the real numbers substituted.
 */
export default function GhrView({ ghr, bits, pc = null, size = null, dataIndex = null, showFormula = false, label = 'Global history register (GHR)' }) {
  if (ghr === null || ghr === undefined || !bits) return <p className="text-sm text-fog">No GHR in the predictor state.</p>
  const squares = Array.from({ length: bits }, (_, k) => (ghr >> (bits - 1 - k)) & 1)
  const base = pc !== null ? pc >>> 2 : null
  const xored = base !== null ? (base ^ ghr) >>> 0 : null
  const index = xored !== null && size ? xored % size : null

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-sage">{label}</h3>
        <span className="font-mono text-[11px] text-fog">
          {ghr.toString(2).padStart(bits, '0')}₂ = {ghr}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="text-[10px] text-fog">oldest</span>
        <div className="flex gap-1" role="list" aria-label="History bits, oldest to newest">
          {squares.map((b, k) => (
            <span
              role="listitem"
              key={k}
              title={b ? 'Taken' : 'Not taken'}
              className={cx(
                'grid size-8 place-items-center rounded-md font-mono text-sm font-semibold ring-1 ring-inset',
                b ? 'bg-taken/25 text-taken ring-taken/60' : 'bg-nottaken/20 text-nottaken ring-nottaken/50',
                k === bits - 1 && 'outline-2 outline-offset-1 outline-highlight/60',
              )}
            >
              {b}
            </span>
          ))}
        </div>
        <span className="text-[10px] text-fog">newest</span>
      </div>

      {showFormula && (
        <div className="mt-4 rounded-lg bg-night/70 px-3 py-2.5 font-mono text-xs leading-6 ring-1 ring-inset ring-moss">
          <div className="text-sage">index = (PC &gt;&gt; 2 XOR GHR) mod size</div>
          {base !== null && size ? (
            <>
              <div className="text-mint">
                = ({hex(pc)} &gt;&gt; 2 XOR {ghr.toString(2).padStart(bits, '0')}₂) mod {size}
              </div>
              <div className="text-mint">
                = ({hx(base)} XOR {hx(ghr)}) mod {size} = {hx(xored)} mod {size} ={' '}
                <span className="rounded bg-sage px-1.5 py-0.5 font-semibold text-night">{index}</span>
              </div>
              {dataIndex !== null && dataIndex !== index && (
                <div className="mt-1 text-stall">The engine reported entry {dataIndex} for this branch.</div>
              )}
            </>
          ) : (
            <div className="text-fog">No branch selected — the formula needs a branch PC.</div>
          )}
        </div>
      )}
    </div>
  )
}
