import { useMemo } from 'react'
import { Hammer, FileCode2 } from 'lucide-react'
import { useSim } from '../../store/simStore.js'
import { selectInstructions } from '../../store/selectors.js'
import { hex, cx } from '../../lib/format.js'
import { regName } from '../../lib/mips.js'
import Panel from '../../components/Panel.jsx'
import Badge from '../../components/Badge.jsx'
import Tooltip from '../../components/Tooltip.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import Button from '../../components/Button.jsx'

const th = 'px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-fog'
const td = 'px-3 py-1.5 align-middle'

function Reg({ n }) {
  if (n === null || n === undefined) return <span className="text-moss">—</span>
  return (
    <span className="text-mint" title={`register ${n}`}>
      {regName(n)}
    </span>
  )
}

/** Assembled tab: instructions table (pseudo-instructions highlighted), symbol table, .data words. */
export default function AssembledView() {
  const compileResult = useSim((s) => s.compileResult)
  const fallback = useSim(selectInstructions)
  const busy = useSim((s) => s.busy)
  const empty = useSim((s) => !s.source.trim())
  const compile = useSim((s) => s.compile)
  const highlightIndex = useSim((s) => s.highlightIndex)
  const setHighlight = useSim((s) => s.setHighlight)

  const instructions = compileResult?.instructions ?? fallback
  const symbols = useMemo(() => compileResult?.symbols ?? {}, [compileResult])
  const data = useMemo(() => compileResult?.data ?? [], [compileResult])
  const symbolAt = useMemo(() => Object.fromEntries(Object.entries(symbols).map(([k, v]) => [v, k])), [symbols])
  const dataLabels = useMemo(() => new Set(data.map((d) => d.label).filter(Boolean)), [data])

  if (!instructions?.length) {
    return (
      <Panel>
        <EmptyState
          icon={FileCode2}
          title="Nothing assembled yet"
          message="Press Compile to check the program and see the real instructions the assembler produces."
          action={
            <Button variant="primary" icon={Hammer} onClick={() => compile()} loading={busy === 'compile'} disabled={empty ? 'The editor is empty' : busy ? 'Working…' : false}>
              Compile
            </Button>
          }
        />
      </Panel>
    )
  }

  const pseudoCount = instructions.filter((i) => i.fromPseudo).length
  const symbolRows = Object.entries(symbols).sort((a, b) => a[1] - b[1])

  return (
    <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Panel
        title="Instructions"
        subtitle={`${instructions.length} real instruction${instructions.length === 1 ? '' : 's'}${pseudoCount ? ` · ${pseudoCount} from pseudo-instructions` : ''}`}
        flush
        icon={FileCode2}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] font-mono text-xs" onMouseLeave={() => setHighlight(null)}>
            <thead className="border-b border-moss/50">
              <tr>
                <th className={th}>#</th>
                <th className={th}>PC</th>
                <th className={th}>Line · source</th>
                <th className={th}>Instruction</th>
                <th className={th}>rs</th>
                <th className={th}>rt</th>
                <th className={th}>rd</th>
                <th className={cx(th, 'text-right')}>imm</th>
                <th className={th}>target</th>
              </tr>
            </thead>
            <tbody>
              {instructions.map((ins) => (
                <tr
                  key={ins.index}
                  onMouseEnter={() => setHighlight(ins.index)}
                  className={cx('border-b border-moss/25 transition-colors duration-150', ins.index === highlightIndex ? 'bg-pine' : 'hover:bg-pine/50')}
                >
                  <td className={cx(td, 'text-fog tabular')}>{ins.index}</td>
                  <td className={cx(td, 'text-sage tabular')}>{hex(ins.pc)}</td>
                  <td className={cx(td, 'max-w-56 truncate text-fog')} title={ins.source}>
                    <span className="mr-2 text-[10px] text-fog/80">L{ins.line ?? '—'}</span>
                    {ins.source ?? '—'}
                  </td>
                  <td className={td}>
                    <span className="flex items-center gap-2">
                      <span className={ins.fromPseudo ? 'font-semibold text-sage' : 'text-mint'}>{ins.text}</span>
                      {ins.fromPseudo && (
                        <Tooltip label={`expanded from: ${ins.source}`}>
                          <Badge tone="accent" mono={false}>
                            pseudo
                          </Badge>
                        </Tooltip>
                      )}
                    </span>
                  </td>
                  <td className={td}>
                    <Reg n={ins.rs} />
                  </td>
                  <td className={td}>
                    <Reg n={ins.rt} />
                  </td>
                  <td className={td}>
                    <Reg n={ins.rd} />
                  </td>
                  <td className={cx(td, 'text-right tabular', ins.imm === null || ins.imm === undefined ? 'text-moss' : 'text-mint')}>
                    {ins.imm === null || ins.imm === undefined ? '—' : ins.imm}
                  </td>
                  <td className={cx(td, 'whitespace-nowrap')}>
                    {ins.targetAddress === null || ins.targetAddress === undefined ? (
                      <span className="text-moss">—</span>
                    ) : (
                      <>
                        <span className="text-sage tabular">{hex(ins.targetAddress)}</span>
                        {symbolAt[ins.targetAddress] && <span className="ml-2 text-mint">{symbolAt[ins.targetAddress]}</span>}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="flex flex-col gap-4">
        <Panel title="Symbols" subtitle={compileResult ? `${symbolRows.length} label${symbolRows.length === 1 ? '' : 's'}` : 'Compile to see the symbol table'} flush>
          {symbolRows.length === 0 ? (
            <p className="px-4 py-3 text-sm text-fog">{compileResult ? 'No labels in this program.' : 'Press Compile.'}</p>
          ) : (
            <table className="w-full font-mono text-xs">
              <thead className="border-b border-moss/50">
                <tr>
                  <th className={th}>Label</th>
                  <th className={th}>Address</th>
                  <th className={th}>Segment</th>
                </tr>
              </thead>
              <tbody>
                {symbolRows.map(([name, addr]) => (
                  <tr key={name} className="border-b border-moss/25">
                    <td className={cx(td, 'font-semibold text-mint')}>{name}</td>
                    <td className={cx(td, 'text-sage tabular')}>{hex(addr)}</td>
                    <td className={td}>
                      <Badge tone="muted" mono={false}>
                        {dataLabels.has(name) ? '.data' : '.text'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        {data.length > 0 && (
          <Panel title="Data segment" subtitle={`${data.length} word${data.length === 1 ? '' : 's'} (.data)`} flush>
            <table className="w-full font-mono text-xs">
              <thead className="border-b border-moss/50">
                <tr>
                  <th className={th}>Address</th>
                  <th className={th}>Label</th>
                  <th className={cx(th, 'text-right')}>Value</th>
                </tr>
              </thead>
              <tbody>
                {data.map((d) => (
                  <tr key={d.address} className="border-b border-moss/25">
                    <td className={cx(td, 'text-sage tabular')}>{hex(d.address)}</td>
                    <td className={cx(td, 'text-mint')}>{d.label ?? ''}</td>
                    <td className={cx(td, 'text-right text-mint tabular')}>{d.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </div>
    </div>
  )
}
