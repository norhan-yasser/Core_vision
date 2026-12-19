import { useId } from 'react'
import { cx } from '../../lib/format.js'

const TOP = 84
const BOTTOM = 500
const LATCHES = [
  { key: 'IFID', name: 'IF/ID', x: 238, feeds: 'ID' },
  { key: 'IDEX', name: 'ID/EX', x: 490, feeds: 'EX' },
  { key: 'EXMEM', name: 'EX/MEM', x: 796, feeds: 'MEM' },
  { key: 'MEMWB', name: 'MEM/WB', x: 1012, feeds: 'WB' },
]
const COLUMNS = [
  { stage: 'IF', x0: 0, x1: 238 },
  { stage: 'ID', x0: 254, x1: 490 },
  { stage: 'EX', x0: 506, x1: 796 },
  { stage: 'MEM', x0: 812, x1: 1012 },
  { stage: 'WB', x0: 1028, x1: 1200 },
]
const FWD_SRC = { EX_MEM: 'EX/MEM', MEM_WB: 'MEM/WB' }

const STROKE = {
  dim: 'stroke-wire',
  lit: 'stroke-sage',
  fwd: 'stroke-fwd',
  fwdDim: 'stroke-fwd/25',
  wrong: 'stroke-wrong',
  stall: 'stroke-stall',
  read: 'stroke-nottaken',
  write: 'stroke-taken',
}
const MARKER_FILL = {
  dim: 'fill-wire',
  lit: 'fill-sage',
  fwd: 'fill-fwd',
  fwdDim: 'fill-fwd/25',
  wrong: 'fill-wrong',
  stall: 'fill-stall',
  read: 'fill-nottaken',
  write: 'fill-taken',
}
const SHAPE = {
  dim: 'fill-deep stroke-wire',
  lit: 'fill-pine stroke-sage',
  read: 'fill-nottaken/15 stroke-nottaken',
  write: 'fill-taken/15 stroke-taken',
  stall: 'fill-stall/15 stroke-stall',
}

const clip = (text, n) => (!text ? '' : text.length > n ? `${text.slice(0, n - 1)}…` : text)

function Wire({ d, tone = 'dim', dashed = false, animate = false, arrow = true, ids }) {
  const strong = tone !== 'dim' && tone !== 'fwdDim'
  return (
    <path
      d={d}
      fill="none"
      strokeWidth={strong ? 3 : 1.5}
      strokeLinejoin="round"
      strokeDasharray={dashed ? '6 4' : undefined}
      markerEnd={arrow ? `url(#${ids}-${tone})` : undefined}
      className={cx(STROKE[tone], 'transition-colors duration-200', animate && 'animate-dash')}
    />
  )
}

function Label({ x, y, lit, size = 15, anchor = 'middle', children }) {
  return (
    <text x={x} y={y} textAnchor={anchor} className={cx('font-semibold', lit ? 'fill-mint' : 'fill-fog')} style={{ fontSize: size }}>
      {children}
    </text>
  )
}

function Port({ x, y, anchor = 'start', children }) {
  return (
    <text x={x} y={y} textAnchor={anchor} className="fill-fog font-mono" style={{ fontSize: 11 }}>
      {children}
    </text>
  )
}

function Box({ x, y, w, h, label, sub, tone = 'dim', rx = 8, subClass }) {
  const lit = tone !== 'dim'
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={rx} strokeWidth={lit ? 2.5 : 1.5} className={cx(SHAPE[tone], 'transition-colors duration-200')} />
      <Label x={x + w / 2} y={y + h / 2 + (sub ? -3 : 5)} lit={lit}>
        {label}
      </Label>
      {sub && (
        <text x={x + w / 2} y={y + h / 2 + 16} textAnchor="middle" className={cx('font-mono', subClass ?? 'fill-fog')} style={{ fontSize: 12 }}>
          {sub}
        </text>
      )}
    </g>
  )
}

function Oval({ cx: x, cy: y, rx, ry, label, lit, size = 14 }) {
  return (
    <g>
      <ellipse cx={x} cy={y} rx={rx} ry={ry} strokeWidth={lit ? 2.5 : 1.5} className={cx(lit ? SHAPE.lit : SHAPE.dim, 'transition-colors duration-200')} />
      <Label x={x} y={y + 5} lit={lit} size={size}>
        {label}
      </Label>
    </g>
  )
}

function Mux({ points, lit }) {
  return <polygon points={points} strokeWidth={lit ? 2.5 : 1.5} className={cx(lit ? SHAPE.lit : SHAPE.dim, 'transition-colors duration-200')} />
}

function Tag({ x, y, text, tone }) {
  const w = text.length * 8.5 + 16
  const cls = { stall: 'fill-stall', wrong: 'fill-wrong', correct: 'fill-correct' }[tone]
  return (
    <g className="animate-fade-in">
      <rect x={x - w / 2} y={y} width={w} height={20} rx={5} className={cls} />
      <text x={x} y={y + 14} textAnchor="middle" className="fill-night font-mono font-bold" style={{ fontSize: 12 }}>
        {text}
      </text>
    </g>
  )
}

function StageHeader({ col, st, live, stalled }) {
  const w = col.x1 - col.x0 - 12
  const chars = Math.floor((w - 20) / 7.8)
  const flushed = st && st.valid === false
  const frame = !st ? 'fill-none stroke-wire' : flushed ? 'fill-wrong/10 stroke-wrong' : stalled ? 'fill-stall/15 stroke-stall' : live ? 'fill-pine stroke-sage' : 'fill-none stroke-wire'
  const text = !st ? 'fill-fog italic' : flushed ? 'fill-wrong line-through' : 'fill-mint'
  return (
    <g>
      <rect
        x={col.x0 + 6}
        y={8}
        width={w}
        height={54}
        rx={10}
        strokeWidth={live || stalled || flushed ? 2 : 1.5}
        strokeDasharray={!st ? '5 4' : undefined}
        className={cx(frame, 'transition-colors duration-200')}
      />
      <text x={col.x0 + 6 + w / 2} y={30} textAnchor="middle" className={cx('font-mono font-bold tracking-widest', live ? 'fill-sage' : 'fill-dim')} style={{ fontSize: 14 }}>
        {col.stage}
        {stalled ? ' · STALL' : flushed ? ' · FLUSHED' : ''}
      </text>
      <text x={col.x0 + 6 + w / 2} y={51} textAnchor="middle" className={cx('font-mono', text)} style={{ fontSize: 13 }}>
        {!st ? 'bubble' : clip(st.text, chars)}
      </text>
    </g>
  )
}

export default function DatapathSvg({ snapshot, s, className }) {
  const ids = useId().replace(/:/g, '')
  const stages = snapshot?.stages ?? {}
  const flushed = Boolean(s.flush)
  const T = (on, tone = 'lit') => (on ? tone : 'dim')
  const F = (on) => (on ? 'fwd' : 'fwdDim')
  const exmemA = s.fwdA === 'EX_MEM'
  const exmemB = s.fwdB === 'EX_MEM'
  const memwbA = s.fwdA === 'MEM_WB'
  const memwbB = s.fwdB === 'MEM_WB'
  const memTone = s.memRead ? 'read' : s.memWrite ? 'write' : 'dim'

  return (
    <svg
      viewBox="0 0 1200 560"
      preserveAspectRatio="xMidYMid meet"
      className={cx('font-sans', className)}
      role="img"
      aria-label={`Pipelined datapath in cycle ${snapshot?.cycle ?? '—'}`}
    >
      <defs>
        {Object.entries(MARKER_FILL).map(([tone, cls]) => (
          <marker key={tone} id={`${ids}-${tone}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 z" className={cls} />
          </marker>
        ))}
      </defs>

      {COLUMNS.map((col) => (
        <rect
          key={col.stage}
          x={col.x0}
          y={70}
          width={col.x1 - col.x0}
          height={482}
          rx={6}
          className={cx('transition-colors duration-200', s[col.stage] ? 'fill-pine/40' : 'fill-transparent')}
        />
      ))}
      {COLUMNS.map((col) => (
        <StageHeader key={col.stage} col={col} st={stages[col.stage]} live={s[col.stage]} stalled={s.stall && (col.stage === 'IF' || col.stage === 'ID')} />
      ))}

      <Wire ids={ids} d="M44 300 H56" tone={T(s.IF)} />
      <Wire ids={ids} d="M104 300 H130" tone={T(s.IF)} />
      <Wire ids={ids} d="M116 300 V177 H130" tone={T(s.IF)} />
      <Wire ids={ids} d="M178 177 H192 V146 H16 V280 H28" tone={T(s.IF)} />
      <Wire ids={ids} d="M230 300 H238" tone={T(s.IF)} />
      <Wire ids={ids} d="M80 325 V400" tone={T(s.predict)} />
      <Wire ids={ids} d="M36 431 H22 V320 H28" tone={T(s.predict)} />
      <Wire ids={ids} d="M716 230 V76 H8 V300 H28" tone={s.redirect ? 'wrong' : 'dim'} animate={s.redirect} dashed={!s.redirect} />

      <Wire ids={ids} d="M300 92 V82 H80 V275" tone={T(s.stall, 'stall')} />
      <Wire ids={ids} d="M284 118 H254" tone={T(s.stall, 'stall')} />
      <Wire ids={ids} d="M254 170 H314" tone={T(s.ID)} />
      <Wire ids={ids} d="M430 170 H490" tone={T(s.ID)} />
      <Wire ids={ids} d="M254 270 H300" tone={T(s.ID)} />
      <Wire ids={ids} d="M254 340 H300" tone={T(s.idRt)} />
      <Wire ids={ids} d="M434 270 H490" tone={T(s.ID)} />
      <Wire ids={ids} d="M434 340 H490" tone={T(s.idRt)} />
      <Wire ids={ids} d="M254 450 H314" tone={T(s.idImm)} />
      <Wire ids={ids} d="M406 450 H490" tone={T(s.idImm)} />

      <Wire ids={ids} d="M506 170 H796" tone={T(s.EX)} />
      <Wire ids={ids} d="M506 255 H560" tone={T(s.exRs && !s.fwdA)} />
      <Wire ids={ids} d="M506 335 H560" tone={T(s.exRt && !s.fwdB)} />
      <Wire ids={ids} d="M578 270 H664" tone={T(s.exRs || Boolean(s.fwdA))} />
      <Wire ids={ids} d="M578 350 H612" tone={T(s.exRt || Boolean(s.fwdB))} />
      <Wire ids={ids} d="M506 450 H598 V390 H612" tone={T(s.exImm)} />
      <Wire ids={ids} d="M628 370 H664" tone={T(s.EX)} />
      <Wire ids={ids} d="M744 320 H796" tone={T(s.EX)} />
      <Wire ids={ids} d="M592 350 V485 H796" tone={T(s.exStore)} />

      <Wire ids={ids} d="M812 170 H1012" tone={T(s.MEM)} />
      <Wire ids={ids} d="M812 320 H864" tone={memTone} />
      <Wire ids={ids} d="M836 320 V440 H1012" tone={T(s.memBypass)} />
      <Wire ids={ids} d="M812 485 H920 V390" tone={s.memWrite ? 'write' : 'dim'} />
      <Wire ids={ids} d="M976 320 H1012" tone={s.memRead ? 'read' : 'dim'} />

      <Wire ids={ids} d="M1028 320 H1072" tone={T(s.wbFromMem)} />
      <Wire ids={ids} d="M1028 440 H1072" tone={T(s.WB && !s.wbFromMem)} />
      <Wire ids={ids} d="M1090 382 H1160 V545 H420 V378" tone={T(s.wbWrite)} />

      <Wire ids={ids} d="M824 320 V512 H540" tone={F(exmemA || exmemB)} dashed animate={exmemA || exmemB} arrow={false} />
      <Wire ids={ids} d="M540 512 V270 H560" tone={F(exmemA)} dashed animate={exmemA} />
      <Wire ids={ids} d="M548 512 V350 H560" tone={F(exmemB)} dashed animate={exmemB} />
      <Wire ids={ids} d="M1130 382 V530 H524" tone={F(memwbA || memwbB)} dashed animate={memwbA || memwbB} arrow={false} />
      <Wire ids={ids} d="M524 530 V285 H560" tone={F(memwbA)} dashed animate={memwbA} />
      <Wire ids={ids} d="M532 530 V365 H560" tone={F(memwbB)} dashed animate={memwbB} />

      <Mux points="28,265 44,275 44,325 28,335" lit={s.IF} />
      <Box x={56} y={275} w={48} h={50} label="PC" tone={s.stall ? 'stall' : T(s.IF)} rx={6} />
      <Box x={130} y={160} w={48} h={34} label="+4" tone={T(s.IF)} rx={6} />
      <Box x={130} y={245} w={100} h={110} label="Instruction" sub="memory" tone={T(s.IF)} />
      <Box
        x={36}
        y={400}
        w={190}
        h={62}
        label="Branch predictor"
        sub={s.predict ? `predict ${s.predictTaken ? 'T' : 'NT'}` : 'idle'}
        subClass={s.predict ? (s.predictTaken ? 'fill-taken' : 'fill-nottaken') : 'fill-fog'}
        tone={T(s.predict)}
      />

      <Box x={284} y={92} w={136} h={34} label="Hazard unit" tone={s.stall ? 'stall' : 'dim'} rx={6} />
      <Oval cx={372} cy={170} rx={58} ry={22} label="Control" lit={s.ID} />
      <Box
        x={300}
        y={228}
        w={134}
        h={150}
        label="Registers"
        sub={s.wbWrite ? `write ${s.written.join(', ')}` : undefined}
        subClass="fill-changed"
        tone={T(s.ID || s.wbWrite)}
      />
      <Port x={306} y={274}>rs</Port>
      <Port x={306} y={344}>rt</Port>
      <Port x={428} y={274} anchor="end">A</Port>
      <Port x={428} y={344} anchor="end">B</Port>
      <Oval cx={360} cy={450} rx={46} ry={18} label="Sign-ext" lit={s.idImm} size={13} />

      <Mux points="560,240 578,250 578,290 560,300" lit={s.exRs || Boolean(s.fwdA)} />
      <Mux points="560,320 578,330 578,370 560,380" lit={s.exRt || Boolean(s.fwdB)} />
      <Mux points="612,335 628,345 628,395 612,405" lit={s.EX} />
      <polygon
        points="664,230 744,270 744,370 664,410 664,335 680,320 664,305"
        strokeWidth={s.EX ? 2.5 : 1.5}
        className={cx(s.EX ? SHAPE.lit : SHAPE.dim, 'transition-colors duration-200')}
      />
      <Label x={712} y={326} lit={s.EX} size={17}>
        ALU
      </Label>

      <Box
        x={864}
        y={265}
        w={112}
        h={125}
        label="Data"
        sub={s.memAccess ? `${s.memAccess.type} ${s.memAccess.value}` : 'memory'}
        subClass={s.memRead ? 'fill-nottaken' : s.memWrite ? 'fill-taken' : 'fill-fog'}
        tone={s.memRead ? 'read' : s.memWrite ? 'write' : T(s.MEM)}
      />
      <Port x={838} y={312} anchor="middle">addr</Port>
      <Port x={994} y={312} anchor="middle">rdata</Port>
      <Port x={920} y={384} anchor="middle">wdata</Port>
      <Mux points="1072,300 1090,312 1090,452 1072,464" lit={s.WB} />

      {LATCHES.map((l) => {
        const active = s[l.feeds]
        const grey = flushed && (l.key === 'IFID' || l.key === 'IDEX')
        return (
          <g key={l.key} className={cx('transition-opacity duration-200', grey && 'opacity-40')}>
            <rect
              x={l.x}
              y={TOP}
              width={16}
              height={BOTTOM - TOP}
              rx={3}
              strokeWidth={active ? 2 : 1.5}
              className={cx(active ? 'fill-pine stroke-sage' : 'fill-deep stroke-wire', 'transition-colors duration-200')}
            />
            <text
              x={l.x + 8}
              y={(TOP + BOTTOM) / 2}
              textAnchor="middle"
              dominantBaseline="central"
              transform={`rotate(-90 ${l.x + 8} ${(TOP + BOTTOM) / 2})`}
              className={cx('font-mono font-bold tracking-widest', active ? 'fill-mint' : 'fill-fog')}
              style={{ fontSize: 12 }}
            >
              {l.name}
            </text>
          </g>
        )
      })}

      {s.stall && <Tag x={80} y={248} text="STALL" tone="stall" />}
      {flushed && <Tag x={246} y={462} text="FLUSH" tone="wrong" />}
      {flushed && <Tag x={498} y={462} text="FLUSH" tone="wrong" />}
      {s.resolved && <Tag x={704} y={420} text={s.resolved.correct ? '✓ CORRECT' : '✗ MISPREDICT'} tone={s.resolved.correct ? 'correct' : 'wrong'} />}
      {s.fwdA && (
        <text x={569} y={232} textAnchor="middle" className="fill-fwd font-mono font-bold" style={{ fontSize: 12 }}>
          A ⇠ {FWD_SRC[s.fwdA] ?? s.fwdA}
        </text>
      )}
      {s.fwdB && (
        <text x={569} y={398} textAnchor="middle" className="fill-fwd font-mono font-bold" style={{ fontSize: 12 }}>
          B ⇠ {FWD_SRC[s.fwdB] ?? s.fwdB}
        </text>
      )}
    </svg>
  )
}
