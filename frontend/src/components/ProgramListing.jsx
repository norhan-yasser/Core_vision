import { useSim } from '../store/simStore.js'
import { hex, cx } from '../lib/format.js'
import { STAGES } from '../lib/mips.js'

const STAGE_CHIP = 'rounded px-1 font-mono text-[10px] font-semibold ring-1 ring-inset'

/**
 * Compact listing of the assembled program, linked to `highlightIndex` (hover anywhere → highlight
 * everywhere). Used by the Execution and Pipeline pages.
 *
 * props:
 *  instructions  compiled instructions [{ index, pc, text, line, fromPseudo }]
 *  currentIndex  instruction to mark as "current" (accent outline) — optional
 *  stageMap      { [index]: [{ stage, valid }] } from useStageMap() — optional stage chips
 *  onSelect      (index) => void — optional click handler
 */
export default function ProgramListing({ instructions, currentIndex = null, stageMap = null, onSelect, className, showLine = true }) {
  const highlightIndex = useSim((s) => s.highlightIndex)
  const setHighlight = useSim((s) => s.setHighlight)
  if (!instructions?.length) return null
  return (
    <ol className={cx('font-mono text-xs', className)} onMouseLeave={() => setHighlight(null)}>
      {instructions.map((ins) => {
        const isCurrent = ins.index === currentIndex
        const isHover = ins.index === highlightIndex
        const stages = stageMap?.[ins.index] ?? []
        return (
          <li
            key={ins.index}
            onMouseEnter={() => setHighlight(ins.index)}
            onClick={onSelect ? () => onSelect(ins.index) : undefined}
            className={cx(
              'flex items-center gap-3 rounded-md px-2 py-1 transition-colors duration-150',
              onSelect && 'cursor-pointer',
              isCurrent ? 'bg-moss/60 ring-1 ring-inset ring-highlight' : isHover ? 'bg-pine' : 'hover:bg-pine/60',
            )}
          >
            <span className="w-5 shrink-0 text-right text-fog tabular">{ins.index}</span>
            <span className="w-[5.5rem] shrink-0 text-fog tabular">{hex(ins.pc)}</span>
            <span className={cx('min-w-0 flex-1 truncate', ins.fromPseudo ? 'text-sage' : 'text-mint')} title={ins.fromPseudo ? `expanded from: ${ins.source}` : undefined}>
              {ins.text}
            </span>
            {stages.length > 0 && (
              <span className="flex shrink-0 gap-1">
                {[...stages]
                  .sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage))
                  .map((st) => (
                    <span
                      key={st.stage}
                      className={cx(STAGE_CHIP, st.valid ? 'bg-sage/15 text-sage ring-sage/40' : 'bg-wrong/15 text-wrong ring-wrong/40 line-through')}
                    >
                      {st.stage}
                    </span>
                  ))}
              </span>
            )}
            {showLine && ins.line != null && <span className="w-8 shrink-0 text-right text-[10px] text-fog">L{ins.line}</span>}
          </li>
        )
      })}
    </ol>
  )
}
