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

const THEME_COLOR = { dark: '#0B132B', light: '#F4F6FB' }

export function applyTheme(theme) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (theme === 'light') root.dataset.theme = 'light'
  else delete root.dataset.theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme] ?? THEME_COLOR.dark)
}

const initialTheme = read('cv.theme', 'dark') === 'light' ? 'light' : 'dark'
applyTheme(initialTheme)

export const ZOOM_STEPS = [1, 1.15, 1.3, 1.5, 1.75, 2]
const savedZoom = read('cv.diagramZoom', 'fit')
const initialZoom = ZOOM_STEPS.includes(savedZoom) ? savedZoom : 'fit'

const wide = () => (typeof window === 'undefined' ? true : window.innerWidth >= 1280)

/** Layout-only state (panels, drawers, display preferences). Never holds simulation data. */
export const useUI = create((set, get) => ({
  rightPanelOpen: read('cv.rightPanel', wide()),
  sidebarCollapsed: read('cv.sidebarCollapsed', !wide()),
  configOpen: false,
  runChoice: read('cv.runChoice', 'pipeline'), // which Run the main button triggers
  registerBase: read('cv.registerBase', 'dec'), // 'dec' | 'hex'
  theme: initialTheme,
  diagramZoom: initialZoom,
  focusMode: false,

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
  toggleTheme: () => {
    const theme = get().theme === 'light' ? 'dark' : 'light'
    write('cv.theme', theme)
    applyTheme(theme)
    set({ theme })
  },
  setDiagramZoom: (zoom) => {
    write('cv.diagramZoom', zoom)
    set({ diagramZoom: zoom })
  },
  setFocusMode: (on) => set({ focusMode: Boolean(on) }),
  setRegisterBase: (base) => {
    write('cv.registerBase', base)
    set({ registerBase: base })
  },
}))
