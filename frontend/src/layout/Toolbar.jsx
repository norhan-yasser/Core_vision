import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  Hammer,
  Play,
  Pause,
  StepBack,
  StepForward,
  SkipForward,
  RotateCcw,
  Settings,
  ChevronDown,
  PanelRight,
  Gauge,
  Rows3,
  ListOrdered,
  Sun,
  Moon,
} from 'lucide-react'
import { useSim, SPEED_MIN, SPEED_MAX, NO_ANIMATION_BELOW_MS } from '../store/simStore.js'
import { selectIndex, selectTotal } from '../store/selectors.js'
import { useUI } from '../store/uiStore.js'
import Button from '../components/Button.jsx'
import Tooltip from '../components/Tooltip.jsx'
import { cx } from '../lib/format.js'

const RUN_OPTIONS = {
  pipeline: { label: 'Pipeline', icon: Rows3, desc: 'Cycle-by-cycle 5-stage pipeline with one predictor → snapshots, cycles, CPI.' },
  trace: { label: 'Trace', icon: ListOrdered, desc: 'Execute once, record every branch, replay all selected predictors → accuracy.' },
}

function RunButton() {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const choice = useUI((s) => s.runChoice)
  const setChoice = useUI((s) => s.setRunChoice)
  const busy = useSim((s) => s.busy)
  const empty = useSim((s) => !s.source.trim())
  const runTrace = useSim((s) => s.runTrace)
  const runPipeline = useSim((s) => s.runPipeline)

  useEffect(() => {
    if (!open) return
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const go = (c) => {
    setChoice(c)
    setOpen(false)
    return c === 'trace' ? runTrace() : runPipeline()
  }
  const reason = busy ? 'Working…' : empty ? 'The editor is empty: write a program or pick a sample' : null
  const loading = busy === 'run' || busy === 'pipeline'
  const Opt = RUN_OPTIONS[choice]

  return (
    <div ref={ref} className="relative flex">
      <Tooltip label={reason ?? `Run in ${Opt.label} mode (Ctrl+Enter)`}>
        <button
          type="button"
          disabled={Boolean(reason)}
          onClick={() => go(choice)}
          className="inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-l-lg bg-sage pl-3 pr-2.5 text-sm font-semibold text-night transition-colors hover:bg-mint disabled:pointer-events-none disabled:opacity-40"
        >
          {loading ? <span className="size-4 animate-spin rounded-full border-2 border-night/30 border-t-night" aria-hidden /> : <Play className="size-4" fill="currentColor" aria-hidden />}
          Run <span className="font-normal opacity-75">· {Opt.label}</span>
        </button>
      </Tooltip>
      <button
        type="button"
        aria-label="Choose run mode"
        aria-expanded={open}
        disabled={Boolean(busy)}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 items-center rounded-r-lg border-l border-night/30 bg-sage px-1.5 text-night transition-colors hover:bg-mint disabled:opacity-40"
      >
        <ChevronDown className="size-4" />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-50 mt-1.5 w-80 animate-fade-in rounded-xl border border-moss bg-night p-1.5 shadow-overlay">
          {Object.entries(RUN_OPTIONS).map(([key, o]) => (
            <button
              key={key}
              role="menuitem"
              disabled={Boolean(reason)}
              onClick={() => go(key)}
              className={cx('flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-pine disabled:opacity-40', key === choice && 'bg-pine/60')}
            >
              <o.icon className="mt-0.5 size-4 text-sage" aria-hidden />
              <span>
                <span className="block text-sm font-medium text-mint">
                  {o.label} <span className="font-mono text-[11px] text-fog">POST /api/{key === 'trace' ? 'run' : 'pipeline'}</span>
                </span>
                <span className="block text-xs text-fog">{o.desc}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function SpeedControl() {
  const speed = useSim((s) => s.speed)
  const setSpeed = useSim((s) => s.setSpeed)
  return (
    <Tooltip label={`${speed} ms per cycle${speed < NO_ANIMATION_BELOW_MS ? ' · animations off' : ''}. Lower = faster.`}>
      <label className="flex items-center gap-2 rounded-lg px-2 text-xs text-fog">
        <Gauge className="size-4 text-sage" aria-hidden />
        <span className="sr-only">Speed (ms per cycle)</span>
        <input
          type="range"
          min={SPEED_MIN}
          max={SPEED_MAX}
          step={50}
          value={SPEED_MAX + SPEED_MIN - speed}
          onChange={(e) => setSpeed(SPEED_MAX + SPEED_MIN - Number(e.target.value))}
          className="h-1 w-24 cursor-pointer accent-sage"
          aria-valuetext={`${speed} ms per cycle`}
        />
        <span className="w-14 font-mono tabular text-mint">{speed} ms</span>
      </label>
    </Tooltip>
  )
}

export default function Toolbar() {
  const s = useSim(
    useShallow((st) => ({
      mode: st.mode,
      status: st.status,
      busy: st.busy,
      source: st.source,
      compile: st.compile,
      togglePlay: st.togglePlay,
      back: st.back,
      stepCycle: st.stepCycle,
      stepInstruction: st.stepInstruction,
      reset: st.reset,
    })),
  )
  const total = useSim(selectTotal)
  const index = useSim(selectIndex)
  const toggleRight = useUI((u) => u.toggleRightPanel)
  const rightOpen = useUI((u) => u.rightPanelOpen)
  const setConfigOpen = useUI((u) => u.setConfigOpen)
  const theme = useUI((u) => u.theme)
  const toggleTheme = useUI((u) => u.toggleTheme)

  const unit = s.mode === 'pipeline' ? 'cycle' : 'step'
  const noRun = !total ? 'Run a program first' : null
  const atStart = index <= 0 ? `Already at the first ${unit}` : null
  const atEnd = total && index >= total - 1 ? `Reached the last ${unit}` : null
  const running = s.status === 'running'

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-moss/60 bg-deep px-3">
      <div className="mr-2 flex items-center gap-2.5 pr-2">
        <img src="/favicon.svg" alt="" className="size-7" />
        <div className="hidden whitespace-nowrap leading-tight xl:block">
          <div className="text-sm font-semibold text-mint">Core Vision</div>
          <div className="text-[10px] text-fog">MIPS pipeline · branch prediction</div>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          icon={Hammer}
          onClick={() => s.compile()}
          loading={s.busy === 'compile'}
          disabled={s.busy ? 'Working…' : !s.source.trim() ? 'The editor is empty' : false}
          tooltip="Check the code and assemble it (POST /api/compile)"
        >
          Compile
        </Button>
        <RunButton />
      </div>

      <div className="mx-1 h-6 w-px bg-moss/70" aria-hidden />

      <div className="flex items-center gap-1" role="group" aria-label="Playback">
        <Button
          variant="ghost"
          iconOnly
          icon={running ? Pause : Play}
          onClick={s.togglePlay}
          disabled={noRun}
          tooltip={running ? 'Pause (Space)' : 'Resume auto-play (Space)'}
        />
        <Button variant="ghost" iconOnly icon={StepBack} onClick={s.back} disabled={noRun ?? atStart} tooltip={`Back one ${unit} (←)`} />
        <Button
          variant="ghost"
          size="md"
          icon={StepForward}
          onClick={s.stepCycle}
          disabled={noRun ?? atEnd}
          tooltip={s.mode === 'pipeline' ? 'Step cycle: advance exactly one clock cycle (→)' : 'Step: execute the next instruction (→)'}
          className="px-2"
        >
          <span className="hidden xl:inline">Cycle</span>
        </Button>
        <Button
          variant="ghost"
          size="md"
          icon={SkipForward}
          onClick={s.stepInstruction}
          disabled={noRun ?? atEnd}
          tooltip={
            s.mode === 'pipeline'
              ? 'Step instruction: advance until the next cycle where an instruction retires (Shift+→)'
              : 'In trace mode every step is one instruction (Shift+→)'
          }
          className="px-2"
        >
          <span className="hidden xl:inline">Instr</span>
        </Button>
        <Button variant="ghost" iconOnly icon={RotateCcw} onClick={s.reset} disabled={noRun ?? atStart} tooltip={`Back to the first ${unit}; keeps the results`} />
      </div>

      <div className="mx-1 h-6 w-px bg-moss/70" aria-hidden />
      <SpeedControl />

      <div className="ml-auto flex items-center gap-1.5">
        <Button
          variant="ghost"
          iconOnly
          icon={theme === 'light' ? Moon : Sun}
          onClick={toggleTheme}
          tooltip={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          tooltipAlign="end"
        />
        <Button icon={Settings} onClick={() => setConfigOpen(true)} tooltip="Predictor & pipeline configuration" tooltipAlign="end">
          <span className="hidden lg:inline">Config</span>
        </Button>
        <Button
          variant="ghost"
          iconOnly
          icon={PanelRight}
          onClick={toggleRight}
          tooltip={rightOpen ? 'Hide registers & memory' : 'Show registers & memory'}
          tooltipAlign="end"
          className={rightOpen ? 'bg-pine text-mint' : ''}
        />
      </div>
    </header>
  )
}
