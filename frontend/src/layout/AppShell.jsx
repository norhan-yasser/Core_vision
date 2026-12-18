import { useEffect } from 'react'
import { Outlet } from 'react-router'
import { useSim, NO_ANIMATION_BELOW_MS } from '../store/simStore.js'
import { useUI } from '../store/uiStore.js'
import Toolbar from './Toolbar.jsx'
import Sidebar from './Sidebar.jsx'
import StatusBar from './StatusBar.jsx'
import RightPanel from './RightPanel.jsx'
import ConfigDrawer from './ConfigDrawer.jsx'
import Toaster from '../components/Toast.jsx'

const isTyping = (el) => el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.closest?.('.cm-editor'))

/** Keyboard: Space play/pause · ← back · → step cycle · Shift+→ step instruction · Ctrl/⌘+Enter run. */
function useShortcuts() {
  useEffect(() => {
    const onKey = (e) => {
      const s = useSim.getState()
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        return useUI.getState().runChoice === 'trace' ? s.runTrace() : s.runPipeline()
      }
      if (isTyping(e.target) || e.altKey || e.ctrlKey || e.metaKey || useUI.getState().configOpen) return
      if (e.key === ' ') {
        e.preventDefault()
        s.togglePlay()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        s.back()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (e.shiftKey) s.stepInstruction()
        else s.stepCycle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export default function AppShell() {
  const fast = useSim((s) => s.speed < NO_ANIMATION_BELOW_MS)
  const loadSamples = useSim((s) => s.loadSamples)
  const focus = useUI((s) => s.focusMode)
  useShortcuts()
  useEffect(() => {
    loadSamples()
  }, [loadSamples])

  return (
    <div className={`flex h-full min-w-[1024px] flex-col ${fast ? 'no-anim' : ''}`}>
      <Toolbar />
      <div className="flex min-h-0 flex-1">
        {!focus && <Sidebar />}
        <main className="min-w-0 flex-1 overflow-auto">
          <div className="mx-auto max-w-[1600px] p-5">
            <Outlet />
          </div>
        </main>
        {!focus && <RightPanel />}
      </div>
      <StatusBar />
      <ConfigDrawer />
      <Toaster />
    </div>
  )
}
