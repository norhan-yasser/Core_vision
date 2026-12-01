import { useUI } from '../store/uiStore.js'
import Registers from './Registers.jsx'
import Memory from './Memory.jsx'

/** Collapsible right panel: Registers + Memory. */
export default function RightPanel() {
  const open = useUI((s) => s.rightPanelOpen)
  if (!open) return null
  return (
    <aside aria-label="Registers and memory" className="flex w-72 shrink-0 flex-col border-l border-moss/60 bg-deep/60">
      <Registers />
      <Memory />
    </aside>
  )
}
