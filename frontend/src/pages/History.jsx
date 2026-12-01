import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { History as HistoryIcon, Download, Upload, Trash2, GitCompare, Play } from 'lucide-react'
import { useHistory } from '../store/historyStore.js'
import { useSim } from '../store/simStore.js'
import { toast } from '../store/toastStore.js'
import PageHeader from '../components/PageHeader.jsx'
import Panel from '../components/Panel.jsx'
import Badge from '../components/Badge.jsx'
import Button from '../components/Button.jsx'
import Tooltip from '../components/Tooltip.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { formatDate, num, cx } from '../lib/format.js'
import { predictorLabel } from '../lib/predictors.js'
import { summarize, programName, predictorsText, MODE_ROUTE, MODE_LABEL, isValidEntry } from './history/historyModel.js'
import HistoryCompare from './history/HistoryCompare.jsx'

const MODE_TONE = { pipeline: 'accent', trace: 'muted', compare: 'solid' }

function exportJson(entries) {
  const payload = { app: 'core-vision', version: 1, exportedAt: new Date().toISOString(), entries }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `core-vision-history-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function History() {
  const entries = useHistory((s) => s.entries)
  const remove = useHistory((s) => s.remove)
  const clear = useHistory((s) => s.clear)
  const importEntries = useHistory((s) => s.importEntries)
  const busy = useSim((s) => s.busy)
  const navigate = useNavigate()
  const fileRef = useRef(null)
  const [selected, setSelected] = useState([])
  const [comparing, setComparing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  const live = selected.filter((id) => entries.some((e) => e.id === id))
  const pair = live.length === 2 ? live.map((id) => entries.find((e) => e.id === id)) : null

  const toggle = (id) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))

  const load = (entry) => {
    navigate(MODE_ROUTE[entry.mode] ?? '/pipeline')
    useSim.getState().loadHistoryEntry(entry)
  }

  const onImport = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const json = JSON.parse(await file.text())
      const list = Array.isArray(json) ? json : json?.entries
      if (!Array.isArray(list)) throw new Error('no entries')
      const valid = list.filter(isValidEntry).length
      const added = importEntries(list)
      const skipped = list.length - valid
      if (added) toast.success(`Imported ${added} run${added === 1 ? '' : 's'}${skipped ? ` (${skipped} invalid skipped)` : ''}.`)
      else toast.info(valid ? 'Nothing new to import: every run is already in your history.' : 'The file has no valid history entries.')
    } catch {
      toast.error('This file is not a valid Core Vision history export (JSON).')
    }
  }

  const compareReason = live.length === 2 ? null : `Select exactly two runs (${live.length} selected)`

  return (
    <>
      <PageHeader
        title="History"
        description="Every successful run is saved in this browser (source, config and metrics, never the snapshots)."
        actions={
          <>
            <Button icon={GitCompare} onClick={() => setComparing(true)} disabled={compareReason ?? false}>
              Compare selected
            </Button>
            <Button icon={Upload} onClick={() => fileRef.current?.click()} tooltip="Merge runs from a JSON export">
              Import JSON
            </Button>
            <Button icon={Download} onClick={() => exportJson(entries)} disabled={entries.length ? false : 'No runs to export'}>
              Export JSON
            </Button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={onImport} />
          </>
        }
      />

      {comparing && pair && <HistoryCompare a={pair[0]} b={pair[1]} onClose={() => setComparing(false)} />}

      {entries.length === 0 ? (
        <Panel>
          <EmptyState
            icon={HistoryIcon}
            title="No runs yet"
            message="Runs are saved here automatically after every successful Trace, Pipeline or Compare. You can also import an exported JSON file."
            action={
              <Button icon={Upload} onClick={() => fileRef.current?.click()}>
                Import JSON
              </Button>
            }
          />
        </Panel>
      ) : (
        <Panel
          flush
          title={`${entries.length} saved run${entries.length === 1 ? '' : 's'}`}
          subtitle={live.length ? `${live.length} selected` : 'Tick two runs to compare them'}
          actions={
            confirmClear ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-wrong">Delete all {entries.length} runs?</span>
                <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  icon={Trash2}
                  onClick={() => {
                    clear()
                    setSelected([])
                    setComparing(false)
                    setConfirmClear(false)
                    toast.info('History cleared.')
                  }}
                >
                  Delete all
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setConfirmClear(true)}>
                Clear all
              </Button>
            )
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-moss/60 text-left text-[11px] uppercase tracking-wider text-fog">
                  <th className="w-10 py-2 pl-4 font-medium">
                    <span className="sr-only">Select</span>
                  </th>
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Program</th>
                  <th className="py-2 pr-3 font-medium">Mode</th>
                  <th className="py-2 pr-3 font-medium">Predictor(s)</th>
                  <th className="px-2 py-2 text-right font-medium">Accuracy</th>
                  <th className="px-2 py-2 text-right font-medium">CPI</th>
                  <th className="px-2 py-2 text-right font-medium">Cycles</th>
                  <th className="py-2 pl-2 pr-4 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => {
                  const s = summarize(e)
                  const checked = live.includes(e.id)
                  return (
                    <tr key={e.id} className={cx('border-b border-moss/30 transition-colors', checked ? 'bg-moss/30' : 'hover:bg-pine/50')}>
                      <td className="py-2 pl-4">
                        <input type="checkbox" checked={checked} onChange={() => toggle(e.id)} className="accent-sage" aria-label={`Select run from ${formatDate(e.date)}`} />
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 text-xs text-sage">{formatDate(e.date)}</td>
                      <td className="max-w-56 py-2 pr-3">
                        <div className="truncate text-mint" title={e.source}>
                          {programName(e)}
                        </div>
                        {!e.sampleName && <div className="text-[11px] text-fog">custom program</div>}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge tone={MODE_TONE[e.mode] ?? 'muted'} mono={false}>
                          {MODE_LABEL[e.mode] ?? e.mode}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 text-xs text-mint">
                        {s.predictors.length > 1 ? (
                          <Tooltip label={s.predictors.map(predictorLabel).join(', ')}>
                            <span className="cursor-help underline decoration-moss decoration-dotted underline-offset-4">{predictorsText(s.predictors)}</span>
                          </Tooltip>
                        ) : (
                          predictorsText(s.predictors)
                        )}
                        {s.winner && <div className="text-[11px] text-fog">winner: {predictorLabel(s.winner)}</div>}
                      </td>
                      <td className={cx('px-2 py-2 text-right font-mono tabular', s.accuracy === null ? 'text-fog' : 'text-mint')}>
                        {s.accuracy === null ? '—' : `${num(s.accuracy)}%`}
                      </td>
                      <td className={cx('px-2 py-2 text-right font-mono tabular', s.CPI === null ? 'text-fog' : 'text-mint')}>{num(s.CPI)}</td>
                      <td className={cx('px-2 py-2 text-right font-mono tabular', s.cycles === null ? 'text-fog' : 'text-mint')}>{num(s.cycles)}</td>
                      <td className="py-2 pl-2 pr-4">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            icon={Play}
                            onClick={() => load(e)}
                            disabled={busy ? 'Working…' : false}
                            tooltip={`Load the source + config and re-run in ${MODE_LABEL[e.mode] ?? e.mode} mode`}
                          >
                            Load
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            iconOnly
                            icon={Trash2}
                            onClick={() => {
                              remove(e.id)
                              setSelected((cur) => cur.filter((x) => x !== e.id))
                            }}
                            tooltip="Delete this run"
                            className="hover:text-wrong"
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  )
}
