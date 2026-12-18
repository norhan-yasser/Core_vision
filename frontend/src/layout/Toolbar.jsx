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
  PanelRight,
  Gauge,
  Sun,
  Moon,
} from 'lucide-react'
import { useSim, SPEED_MIN, SPEED_MAX, NO_ANIMATION_BELOW_MS } from '../store/simStore.js'
import { selectIndex, selectTotal } from '../store/selectors.js'
import { useUI } from '../store/uiStore.js'
import Button from '../components/Button.jsx'
import Tooltip from '../components/Tooltip.jsx'

function RunButton() {
  const busy = useSim((s) => s.busy)
  const empty = useSim((s) => !s.source.trim())
  const runAll = useSim((s) => s.runAll)
  const reason = busy ? 'Working…' : empty ? 'The editor is empty: write a program or pick a sample' : null
  const loading = busy === 'run'

  return (
    <Tooltip label={reason ?? 'Compile, then run trace, pipeline and compare (Ctrl+Enter)'}>
      <button
        type="button"
        disabled={Boolean(reason)}
        onClick={runAll}
        aria-busy={loading}
        className="inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-lg bg-sage px-3 text-sm font-semibold text-night transition-colors hover:bg-mint disabled:pointer-events-none disabled:opacity-40"
      >
        {loading ? <span className="size-4 animate-spin rounded-full border-2 border-night/30 border-t-night" aria-hidden /> : <Play className="size-4" fill="currentColor" aria-hidden />}
        {loading ? 'Running…' : 'Run'}
      </button>
    </Tooltip>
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
          tooltip="Check the code and assemble it"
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
