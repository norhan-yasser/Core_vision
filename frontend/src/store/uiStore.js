import { create } from 'zustand'

const read = (k, fallback) => {
  try {
    const v = window.localStorage.getItem(k)
    return v === null ? fallback : JSON.parse(v)
  } catch {
    return fallback
  }
}
const write = (k, v) => {
  try {
    window.localStorage.setItem(k, JSON.stringify(v))
  } catch {
    /* per-viewer convenience only */
  }
}

const wide = () => (typeof window === 'undefined' ? true : window.innerWidth >= 1280)

/** Layout-only state (panels, drawers, display preferences). Never holds simulation data. */
export const useUI = create((set, get) => ({
  rightPanelOpen: read('cv.rightPanel', wide()),
  sidebarCollapsed: read('cv.sidebarCollapsed', !wide()),
  configOpen: false,
  runChoice: read('cv.runChoice', 'pipeline'), // which Run the main button triggers
  registerBase: read('cv.registerBase', 'dec'), // 'dec' | 'hex'

  toggleRightPanel: () => {
    write('cv.rightPanel', !get().rightPanelOpen)
    set({ rightPanelOpen: !get().rightPanelOpen })
  },
  toggleSidebar: () => {
    write('cv.sidebarCollapsed', !get().sidebarCollapsed)
    set({ sidebarCollapsed: !get().sidebarCollapsed })
  },
  setConfigOpen: (open) => set({ configOpen: open }),
  setRunChoice: (choice) => {
    write('cv.runChoice', choice)
    set({ runChoice: choice })
  },
  setRegisterBase: (base) => {
    write('cv.registerBase', base)
    set({ registerBase: base })
  },
}))
