import { useUI } from '../store/uiStore.js'
import { useSim } from '../store/simStore.js'
import { selectInstructions } from '../store/selectors.js'
import { opInfo } from '../pages/pipeline/events.js'
import Registers from './Registers.jsx'
import Memory from './Memory.jsx'

function useUsesMemory() {
  const hasData = useSim((s) => (s.compileResult?.data?.length ?? 0) > 0)
  const hasAccess = useSim((s) =>
    (selectInstructions(s) ?? []).some((ins) => {
      const info = opInfo(ins.op)
      return Boolean(info?.isLoad || info?.isStore)
    }),
  )
  return hasData || hasAccess
}

export default function RightPanel() {
  const open = useUI((s) => s.rightPanelOpen)
  const usesMemory = useUsesMemory()
  if (!open) return null
  return (
    <aside aria-label={usesMemory ? 'Registers and memory' : 'Registers'} className="flex w-72 shrink-0 flex-col border-l border-moss/60 bg-deep/60">
      <Registers />
      {usesMemory && <Memory />}
    </aside>
  )
}
