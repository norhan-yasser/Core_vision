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

const wide = () => (typeof window === 'undefined' ? true : window.innerWidth >= 1280)

/** Layout-only state (panels, drawers, display preferences). Never holds simulation data. */
export const useUI = create((set, get) => ({
  rightPanelOpen: read('cv.rightPanel', wide()),
  sidebarCollapsed: read('cv.sidebarCollapsed', !wide()),
  configOpen: false,
  runChoice: read('cv.runChoice', 'pipeline'), // which Run the main button triggers
  registerBase: read('cv.registerBase', 'dec'), // 'dec' | 'hex'
  theme: initialTheme,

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
  setRegisterBase: (base) => {
    write('cv.registerBase', base)
    set({ registerBase: base })
  },
}))
