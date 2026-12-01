import { ChevronRight } from 'lucide-react'
import { useSim } from '../../store/simStore.js'
import Badge, { TNBadge, ResultBadge } from '../../components/Badge.jsx'
import Tooltip from '../../components/Tooltip.jsx'
import { STAGES, STAGE_INFO } from '../../lib/mips.js'
import { hex, cx } from '../../lib/format.js'

const FWD_LABEL = { EX_MEM: 'EX/MEM', MEM_WB: 'MEM/WB' }

function StageBox({ stage, st, snapshot, prevSnapshot, pc, highlighted, onHover }) {
  const flushed = st && st.valid === false
  const stall = Boolean(snapshot.stall)
  const fwd = snapshot.forwarding ?? {}
  const br = snapshot.branchResolved
  const ma = snapshot.memoryAccess
  const changed = snapshot.changedRegisters ?? []

  const badges = []
  if (st) {
    if (flushed) badges.push(<Badge key="fl" tone="wrong">flushed</Badge>)
    if (st.prediction && ['IF', 'ID', 'EX'].includes(stage)) {
      badges.push(
        <span key="pr" className="inline-flex items-center gap-1 text-[10px] text-fog">
          pred <TNBadge taken={Boolean(st.prediction.taken)} />
        </span>,
      )
    }
    if (stage === 'EX' && br && !flushed && (pc === null || pc === undefined || br.pc === pc)) {
      badges.push(
        <span key="act" className="inline-flex items-center gap-1 text-[10px] text-fog">
          actual <TNBadge taken={Boolean(br.actual)} />
        </span>,
      )
      badges.push(<ResultBadge key="res" correct={Boolean(br.correct)} />)
    }
    if (stage === 'ID' && stall && !flushed) badges.push(<Badge key="st" tone="stall">stall</Badge>)
    if (stage === 'IF' && stall && !flushed) badges.push(<Badge key="held" tone="stall">held</Badge>)
    if (stage === 'EX' && !flushed) {
      if (fwd.A && fwd.A !== 'NONE') badges.push(<Badge key="fa" tone="fwd">A ⇠ {FWD_LABEL[fwd.A] ?? fwd.A}</Badge>)
      if (fwd.B && fwd.B !== 'NONE') badges.push(<Badge key="fb" tone="fwd">B ⇠ {FWD_LABEL[fwd.B] ?? fwd.B}</Badge>)
    }
    if (stage === 'MEM' && ma) {
      badges.push(
        <Badge key="ma" tone={ma.type === 'read' ? 'nottaken' : 'taken'}>
          {ma.type} {hex(ma.address)}
        </Badge>,
      )
    }
    if (stage === 'WB' && snapshot.retired === 1) {
      badges.push(<Badge key="ret" tone="accent">retired</Badge>)
      changed.forEach((r) => badges.push(<Badge key={`w${r}`} tone="changed">{r}</Badge>))
    }
  }

  const bubbleNote = !st && stage === 'EX' && prevSnapshot?.stall ? 'inserted by the stall' : null

  return (
    <div
      onMouseEnter={st ? () => onHover(st.index) : undefined}
      onMouseLeave={st ? () => onHover(null) : undefined}
      className={cx(
        'flex min-h-28 min-w-0 flex-1 flex-col rounded-xl border p-2.5 transition-colors duration-200',
        !st && 'border-moss/50 bg-stripes',
        st && flushed && 'border-wrong/60 bg-wrong/10',
        st && !flushed && 'border-moss/70 bg-deep',
        stage === 'ID' && stall && st && !flushed && 'border-stall/70',
        highlighted && 'ring-2 ring-highlight',
      )}
    >
      <div className="flex items-center justify-between">
        <Tooltip label={STAGE_INFO[stage]}>
          <span className="cursor-help font-mono text-xs font-bold tracking-wider text-sage">{stage}</span>
        </Tooltip>
        {st && <span className="font-mono text-[10px] text-fog">#{st.index}</span>}
      </div>
      {st ? (
        <>
          <div
            key={`${snapshot.cycle}-${st.index}`}
            title={st.text}
            className={cx('mt-1.5 animate-fade-in truncate font-mono text-[13px]', flushed ? 'text-wrong line-through decoration-2' : 'text-mint')}
          >
            {st.text}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-fog">{pc !== null && pc !== undefined ? hex(pc) : '—'}</div>
          {badges.length > 0 && <div className="mt-auto flex flex-wrap gap-1 pt-2">{badges}</div>}
        </>
      ) : (
        <div className="mt-1.5 flex flex-1 flex-col justify-center">
          <span className="font-mono text-xs text-fog">bubble</span>
          {bubbleNote && <span className="text-[10px] text-stall">{bubbleNote}</span>}
        </div>
      )}
    </div>
  )
}

/** The five stage boxes for the current snapshot. */
export default function StageBoxes({ snapshot, prevSnapshot, instrByIndex }) {
  const highlightIndex = useSim((s) => s.highlightIndex)
  const setHighlight = useSim((s) => s.setHighlight)
  if (!snapshot) return null
  return (
    <div className="flex items-stretch gap-1" aria-label={`Pipeline stages in cycle ${snapshot.cycle}`}>
      {STAGES.map((stage, i) => {
        const st = snapshot.stages?.[stage] ?? null
        return (
          <div key={stage} className="flex min-w-0 flex-1 items-stretch gap-1">
            <StageBox
              stage={stage}
              st={st}
              snapshot={snapshot}
              prevSnapshot={prevSnapshot}
              pc={st ? instrByIndex.get(st.index)?.pc : null}
              highlighted={st !== null && st.index === highlightIndex}
              onHover={setHighlight}
            />
            {i < STAGES.length - 1 && <ChevronRight className="size-4 shrink-0 self-center text-moss" aria-hidden />}
          </div>
        )
      })}
    </div>
  )
}
