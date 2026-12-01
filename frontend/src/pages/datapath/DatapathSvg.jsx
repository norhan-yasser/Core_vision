import { useId } from 'react'
import { cx } from '../../lib/format.js'

/*
 * Simplified MIPS 5-stage pipelined datapath (viewBox 1240 × 610).
 * Every "lit" flag comes from datapathState() — this file only draws.
 *
 * Regions:  IF 0–250 | IF/ID 250 | ID 266–520 | ID/EX 520 | EX 536–830 | EX/MEM 830 | MEM 846–1030 | MEM/WB 1030 | WB 1046–1240
 */

const LATCH_Y = 150
const LATCH_H = 380
const LATCHES = [
  { key: 'IFID', name: 'IF/ID', x: 250, feeds: 'ID' },
  { key: 'IDEX', name: 'ID/EX', x: 520, feeds: 'EX' },
  { key: 'EXMEM', name: 'EX/MEM', x: 830, feeds: 'MEM' },
  { key: 'MEMWB', name: 'MEM/WB', x: 1030, feeds: 'WB' },
]
const REGIONS = [
  { stage: 'IF', x: 125 },
  { stage: 'ID', x: 393 },
  { stage: 'EX', x: 683 },
  { stage: 'MEM', x: 938 },
  { stage: 'WB', x: 1143 },
]

const STROKE = {
  dim: 'stroke-moss',
  lit: 'stroke-sage',
  fwd: 'stroke-fwd',
  fwdDim: 'stroke-fwd/25',
  wrong: 'stroke-wrong',
  stall: 'stroke-stall',
  read: 'stroke-nottaken',
  write: 'stroke-taken',
}
const MARKER_FILL = {
  dim: 'fill-moss',
  lit: 'fill-sage',
  fwd: 'fill-fwd',
  fwdDim: 'fill-fwd/25',
  wrong: 'fill-wrong',
  stall: 'fill-stall',
  read: 'fill-nottaken',
  write: 'fill-taken',
}

const clip = (text, n = 22) => (!text ? '' : text.length > n ? `${text.slice(0, n - 1)}…` : text)

function Wire({ d, tone = 'dim', dashed = false, animate = false, arrow = true, ids }) {
  const strong = tone !== 'dim' && tone !== 'fwdDim'
  return (
    <path
      d={d}
      fill="none"
      strokeWidth={strong ? 2.5 : 1.5}
      strokeLinejoin="round"
      strokeDasharray={dashed ? '5 3' : undefined}
      markerEnd={arrow ? `url(#${ids}-${tone})` : undefined}
      className={cx(STROKE[tone], 'transition-colors duration-200', animate && 'animate-dash')}
    />
  )
}

function Box({ x, y, w, h, label, sub, tone = 'dim', rx = 8, subClass }) {
  const cls = {
    dim: 'fill-deep stroke-moss',
    lit: 'fill-pine stroke-sage',
    read: 'fill-nottaken/15 stroke-nottaken',
    write: 'fill-taken/15 stroke-taken',
    stall: 'fill-stall/10 stroke-stall',
  }[tone]
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={rx} strokeWidth={tone === 'dim' ? 1.5 : 2} className={cx(cls, 'transition-colors duration-200')} />
      <text x={x + w / 2} y={y + h / 2 + (sub ? -4 : 4)} textAnchor="middle" className={cx('text-[13px] font-semibold', tone === 'dim' ? 'fill-fog' : 'fill-mint')}>
        {label}
      </text>
      {sub && (
        <text x={x + w / 2} y={y + h / 2 + 14} textAnchor="middle" className={cx('font-mono text-[12px]', subClass ?? 'fill-sage')}>
          {sub}
        </text>
      )}
    </g>
  )
}

function Mux({ points, label, lit, labelX, labelY }) {
  return (
    <g>
      <polygon points={points} strokeWidth={lit ? 2 : 1.5} className={cx(lit ? 'fill-pine stroke-sage' : 'fill-deep stroke-moss', 'transition-colors duration-200')} />
      {label && (
        <text x={labelX} y={labelY} textAnchor="middle" className={cx('font-mono text-[10px] font-bold', lit ? 'fill-mint' : 'fill-fog')}>
          {label}
        </text>
      )}
    </g>
  )
}

function Tag({ x, y, text, tone }) {
  const w = text.length * 8 + 14
  const cls = { stall: 'fill-stall stroke-stall', wrong: 'fill-wrong stroke-wrong', correct: 'fill-correct stroke-correct' }[tone]
  return (
    <g className="animate-fade-in">
      <rect x={x - w / 2} y={y} width={w} height={18} rx={5} className={cls} />
      <text x={x} y={y + 13} textAnchor="middle" className="fill-night font-mono text-[11px] font-bold">
        {text}
      </text>
    </g>
  )
}

/**
 * @param {object} props
 * @param {object} props.snapshot   current snapshot (for stage texts)
 * @param {object} props.s          datapathState(snapshot)
 */
export default function DatapathSvg({ snapshot, s }) {
  const ids = useId().replace(/:/g, '')
  const stages = snapshot?.stages ?? {}
  const flushed = Boolean(s.flush)
  const T = (on, tone = 'lit') => (on ? tone : 'dim')

  // Forwarding wires: trunk lit when either operand uses that source.
  const exmemA = s.fwdA === 'EX_MEM'
  const exmemB = s.fwdB === 'EX_MEM'
  const memwbA = s.fwdA === 'MEM_WB'
  const memwbB = s.fwdB === 'MEM_WB'
  const F = (on) => (on ? 'fwd' : 'fwdDim')

  const stageText = (stage) => {
    const st = stages[stage]
    if (!st) return { text: 'bubble', cls: 'fill-fog italic' }
    if (st.valid === false) return { text: clip(st.text), cls: 'fill-wrong line-through' }
    return { text: clip(st.text), cls: 'fill-mint' }
  }

  return (
    <svg viewBox="0 0 1240 610" className="h-auto w-full min-w-[900px] font-sans" role="img" aria-label={`Pipelined datapath in cycle ${snapshot?.cycle ?? '—'}`}>
      <defs>
        {Object.entries(MARKER_FILL).map(([tone, cls]) => (
          <marker key={tone} id={`${ids}-${tone}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 z" className={cls} />
          </marker>
        ))}
      </defs>

      {/* stage captions */}
      {REGIONS.map((r) => (
        <text key={r.stage} x={r.x} y={22} textAnchor="middle" className={cx('font-mono text-[14px] font-bold tracking-widest', s[r.stage] ? 'fill-sage' : 'fill-moss')}>
          {r.stage}
        </text>
      ))}

      {/* instruction labels: IF above the instruction memory, then the instruction held in each pipeline register */}
      {(() => {
        const t = stageText('IF')
        return (
          <text x={110} y={132} textAnchor="middle" className={cx('font-mono text-[12px]', t.cls)}>
            {t.text}
          </text>
        )
      })()}
      {LATCHES.map((l) => {
        const t = stageText(l.feeds)
        return (
          <text key={l.key} x={l.x + 8} y={132} textAnchor="middle" className={cx('font-mono text-[12px]', t.cls)}>
            {t.text}
          </text>
        )
      })}

      {/* ── wires (drawn first, under the boxes) ── */}
      {/* IF */}
      <Wire ids={ids} d="M30 325 H48" tone={T(s.IF)} />
      <Wire ids={ids} d="M92 325 H110" tone={T(s.IF)} />
      <Wire ids={ids} d="M100 325 V195 H110" tone={T(s.IF)} />
      <Wire ids={ids} d="M150 195 H160 V172 H6 V305 H14" tone={T(s.IF)} />
      <Wire ids={ids} d="M200 310 H250" tone={T(s.IF)} />
      <Wire ids={ids} d="M70 350 V440" tone={T(s.predict)} />
      <Wire ids={ids} d="M40 470 H10 V345 H14" tone={T(s.predict)} />
      {/* ID */}
      <Wire ids={ids} d="M266 290 H330" tone={T(s.ID)} />
      <Wire ids={ids} d="M266 330 H330" tone={T(s.idRt)} />
      <Wire ids={ids} d="M266 215 H341" tone={T(s.ID)} />
      <Wire ids={ids} d="M445 215 H520" tone={T(s.ID)} />
      <Wire ids={ids} d="M455 282 H520" tone={T(s.ID)} />
      <Wire ids={ids} d="M455 362 H520" tone={T(s.idRt)} />
      <Wire ids={ids} d="M266 460 H354" tone={T(s.idImm)} />
      <Wire ids={ids} d="M430 460 H520" tone={T(s.idImm)} />
      {/* EX */}
      <Wire ids={ids} d="M536 282 H596" tone={T(s.exRs && !s.fwdA)} />
      <Wire ids={ids} d="M536 362 H596" tone={T(s.exRt && !s.fwdB)} />
      <Wire ids={ids} d="M614 300 H650 V295 H690" tone={T(s.exRs)} />
      <Wire ids={ids} d="M614 380 H640" tone={T(s.exRt)} />
      <Wire ids={ids} d="M536 460 H632 V430 H640" tone={T(s.exImm)} />
      <Wire ids={ids} d="M656 405 H672 V395 H690" tone={T(s.EX)} />
      <Wire ids={ids} d="M770 340 H830" tone={T(s.EX)} />
      <Wire ids={ids} d="M622 380 V490 H830" tone={T(s.exStore)} />
      <Wire ids={ids} d="M536 215 H830" tone={T(s.EX)} />
      {/* MEM */}
      <Wire ids={ids} d="M846 340 H880" tone={s.memRead ? 'read' : s.memWrite ? 'write' : 'dim'} />
      <Wire ids={ids} d="M860 340 V450 H1030" tone={T(s.memBypass)} />
      <Wire ids={ids} d="M846 490 H932 V420" tone={s.memWrite ? 'write' : 'dim'} />
      <Wire ids={ids} d="M985 340 H1030" tone={s.memRead ? 'read' : 'dim'} />
      <Wire ids={ids} d="M846 215 H1030" tone={T(s.MEM)} />
      <Wire ids={ids} d="M910 215 V300" tone={s.memRead ? 'read' : s.memWrite ? 'write' : 'dim'} />
      {/* WB */}
      <Wire ids={ids} d="M1046 340 H1090" tone={T(s.wbFromMem)} />
      <Wire ids={ids} d="M1046 450 H1090" tone={T(s.WB && !s.wbFromMem)} />
      <Wire ids={ids} d="M1108 395 H1150 V586 H440 V400" tone={T(s.wbWrite)} />
      {/* forwarding (dashed violet, lit only when used) */}
      <Wire ids={ids} d="M866 450 V548 H564" tone={F(exmemA || exmemB)} dashed animate={exmemA || exmemB} arrow={false} />
      <Wire ids={ids} d="M564 548 H556 V300 H596" tone={F(exmemA)} dashed animate={exmemA} />
      <Wire ids={ids} d="M564 548 V380 H596" tone={F(exmemB)} dashed animate={exmemB} />
      <Wire ids={ids} d="M1150 566 H580" tone={F(memwbA || memwbB)} dashed animate={memwbA || memwbB} arrow={false} />
      <Wire ids={ids} d="M580 566 H572 V318 H596" tone={F(memwbA)} dashed animate={memwbA} />
      <Wire ids={ids} d="M580 566 V398 H596" tone={F(memwbB)} dashed animate={memwbB} />
      {/* hazard unit → PC & IF/ID write enable */}
      <Wire ids={ids} d="M290 158 V144 H70 V300" tone={T(s.stall, 'stall')} />
      <Wire ids={ids} d="M290 172 H266" tone={T(s.stall, 'stall')} />
      {/* branch resolved in EX → PC redirect */}
      <Wire ids={ids} d="M730 282 V92 H22 V290" tone={s.redirect ? 'wrong' : 'dim'} animate={s.redirect} dashed={!s.redirect} />

      {/* ── boxes ── */}
      <Mux points="14,290 30,300 30,350 14,360" lit={s.IF} />
      <Box x={48} y={300} w={44} h={50} label="PC" tone={s.stall ? 'stall' : T(s.IF)} rx={6} />
      <Box x={110} y={180} w={40} h={30} label="+4" tone={T(s.IF)} rx={6} />
      <Box x={110} y={270} w={90} h={110} label="Instr" sub="memory" tone={T(s.IF)} />
      <Box
        x={40}
        y={440}
        w={160}
        h={56}
        label="Branch predictor"
        sub={s.predict ? `predict ${s.predictTaken ? 'T' : 'NT'}` : undefined}
        subClass={s.predictTaken ? 'fill-taken' : 'fill-nottaken'}
        tone={T(s.predict)}
      />

      <Box x={290} y={150} w={120} h={32} label="Hazard unit" tone={s.stall ? 'stall' : 'dim'} rx={6} />
      <g>
        <ellipse cx={393} cy={215} rx={52} ry={22} strokeWidth={s.ID ? 2 : 1.5} className={cx(s.ID ? 'fill-pine stroke-sage' : 'fill-deep stroke-moss', 'transition-colors duration-200')} />
        <text x={393} y={220} textAnchor="middle" className={cx('text-[13px] font-semibold', s.ID ? 'fill-mint' : 'fill-fog')}>
          Control
        </text>
      </g>
      <Box x={330} y={260} w={125} h={140} label="Registers" sub={s.wbWrite ? `write ${s.written.join(', ')}` : undefined} subClass="fill-changed" tone={T(s.ID || s.wbWrite)} />
      <g>
        <ellipse cx={392} cy={460} rx={38} ry={18} strokeWidth={s.idImm ? 2 : 1.5} className={cx(s.idImm ? 'fill-pine stroke-sage' : 'fill-deep stroke-moss', 'transition-colors duration-200')} />
        <text x={392} y={464} textAnchor="middle" className={cx('text-[11px] font-semibold', s.idImm ? 'fill-mint' : 'fill-fog')}>
          Sign-ext
        </text>
      </g>

      <Mux points="596,270 614,280 614,320 596,330" label="A" labelX={605} labelY={304} lit={s.exRs || Boolean(s.fwdA)} />
      <Mux points="596,350 614,360 614,400 596,410" label="B" labelX={605} labelY={384} lit={s.exRt || Boolean(s.fwdB)} />
      <Mux points="640,365 656,375 656,435 640,445" lit={s.EX} />
      <polygon
        points="690,262 770,302 770,378 690,418 690,355 706,340 690,325"
        strokeWidth={s.EX ? 2 : 1.5}
        className={cx(s.EX ? 'fill-pine stroke-sage' : 'fill-deep stroke-moss', 'transition-colors duration-200')}
      />
      <text x={738} y={345} textAnchor="middle" className={cx('text-[14px] font-bold', s.EX ? 'fill-mint' : 'fill-fog')}>
        ALU
      </text>

      <Box
        x={880}
        y={300}
        w={105}
        h={120}
        label="Data"
        sub={s.memAccess ? `${s.memAccess.type} ${s.memAccess.value}` : 'memory'}
        subClass={s.memRead ? 'fill-nottaken' : s.memWrite ? 'fill-taken' : 'fill-fog'}
        tone={s.memRead ? 'read' : s.memWrite ? 'write' : T(s.MEM)}
      />
      <Mux points="1090,320 1108,332 1108,458 1090,470" lit={s.WB} />

      {/* pipeline registers */}
      {LATCHES.map((l) => {
        const active = s[l.feeds]
        const grey = flushed && (l.key === 'IFID' || l.key === 'IDEX')
        return (
          <g key={l.key} className={cx('transition-opacity duration-200', grey && 'opacity-40')}>
            <rect
              x={l.x}
              y={LATCH_Y}
              width={16}
              height={LATCH_H}
              rx={3}
              strokeWidth={active ? 2 : 1.5}
              className={cx(grey ? 'fill-moss stroke-fog' : active ? 'fill-moss stroke-sage' : 'fill-pine stroke-moss', 'transition-colors duration-200')}
            />
            <text
              x={l.x + 8}
              y={LATCH_Y + LATCH_H / 2}
              textAnchor="middle"
              dominantBaseline="central"
              transform={`rotate(-90 ${l.x + 8} ${LATCH_Y + LATCH_H / 2})`}
              className={cx('font-mono text-[11px] font-bold tracking-widest', active ? 'fill-mint' : 'fill-fog')}
            >
              {l.name}
            </text>
          </g>
        )
      })}

      {/* status tags */}
      {s.stall && <Tag x={70} y={278} text="STALL" tone="stall" />}
      {s.stall && <Tag x={258} y={470} text="STALL" tone="stall" />}
      {flushed && <Tag x={258} y={500} text="FLUSH" tone="wrong" />}
      {flushed && <Tag x={528} y={500} text="FLUSH" tone="wrong" />}
      {s.resolved && (
        <Tag x={730} y={238} text={s.resolved.correct ? '✓ CORRECT' : '✗ MISPREDICT'} tone={s.resolved.correct ? 'correct' : 'wrong'} />
      )}
      {s.fwdA && (
        <text x={556} y={262} textAnchor="middle" className="fill-fwd font-mono text-[11px] font-bold">
          A⇠{s.fwdA === 'EX_MEM' ? 'EX/MEM' : 'MEM/WB'}
        </text>
      )}
      {s.fwdB && (
        <text x={605} y={345} textAnchor="middle" className="fill-fwd font-mono text-[11px] font-bold">
          B⇠{s.fwdB === 'EX_MEM' ? 'EX/MEM' : 'MEM/WB'}
        </text>
      )}
    </svg>
  )
}
