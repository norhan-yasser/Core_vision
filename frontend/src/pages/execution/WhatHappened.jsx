import { ArrowRight } from 'lucide-react'
import { regName } from '../../lib/mips.js'
import { hex, cx } from '../../lib/format.js'
import { TNBadge } from '../../components/Badge.jsx'

const Arrow = () => <ArrowRight className="size-3.5 shrink-0 text-fog" aria-label="then" />
const Chip = ({ children, className }) => <span className={cx('rounded-md bg-pine px-2 py-0.5 text-mint ring-1 ring-inset ring-moss', className)}>{children}</span>

/**
 * One-line explanation of the current trace step, built only from the step and its instruction:
 *   bne $t0, $t1 → $t0=1, $t1=4 → not equal → Taken → recorded as branch #1
 */
export default function WhatHappened({ step, ins, symbolAt, tick }) {
  if (!step) return <p className="text-sm text-fog">No step selected.</p>
  const op = String(ins?.op ?? step.text.split(' ')[0]).toUpperCase()
  const parts = []

  if (step.branch) {
    const { a, b, taken, n } = step.branch
    const ra = regName(ins?.rs) ?? 'rs'
    const rb = regName(ins?.rt) ?? 'rt'
    const target = ins?.targetAddress
    parts.push(
      <Chip key="v">
        {ra}={a ?? '—'}, {rb}={b ?? '—'}
      </Chip>,
      <span key="rel" className="text-sage">
        {a === b ? 'equal' : 'not equal'}
      </span>,
      <TNBadge key="t" taken={taken} long />,
      <span key="rec" className="text-sage">
        recorded as <span className="font-semibold text-mint">branch #{n}</span>
      </span>,
    )
    if (taken && target != null) {
      parts.push(
        <span key="next" className="text-fog">
          next PC {symbolAt?.[target] ? <span className="text-mint">{symbolAt[target]}</span> : null} <span className="text-sage">{hex(target)}</span>
        </span>,
      )
    }
  } else if (op === 'J') {
    const target = ins?.targetAddress
    parts.push(
      <span key="j" className="text-sage">
        jump to {target != null ? <span className="text-mint">{symbolAt?.[target] ?? hex(target)}</span> : '—'}
        {target != null && symbolAt?.[target] ? <span className="text-fog"> ({hex(target)})</span> : null}
      </span>,
    )
  } else if (step.changedRegister) {
    parts.push(
      <span key={`c-${tick}`} className="animate-glow rounded-md px-2 py-0.5 font-semibold text-changed ring-1 ring-inset ring-changed/50">
        {step.changedRegister} = {step.value ?? '—'}
      </span>,
    )
  } else if (op === 'SW') {
    parts.push(
      <span key="sw" className="text-sage">
        stores {regName(ins?.rt) ?? 'rt'} to memory <span className="text-fog">(addresses are tracked in Pipeline mode)</span>
      </span>,
    )
  } else {
    parts.push(
      <span key="none" className="text-fog">
        no register changed
      </span>,
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-2 font-mono text-sm">
      <Chip className="font-semibold">{step.text}</Chip>
      {parts.map((p, k) => (
        <span key={k} className="flex items-center gap-2">
          <Arrow />
          {p}
        </span>
      ))}
    </div>
  )
}
