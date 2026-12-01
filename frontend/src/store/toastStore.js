import { create } from 'zustand'

let nextId = 1

/** Tiny toast queue. tone: 'error' | 'success' | 'info' | 'warning' */
export const useToasts = create((set, get) => ({
  toasts: [],
  push: (message, tone = 'info', ms = 4500) => {
    const id = nextId++
    set({ toasts: [...get().toasts.slice(-3), { id, message, tone }] })
    if (ms) setTimeout(() => get().dismiss(id), ms)
    return id
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}))

export const toast = {
  error: (m) => useToasts.getState().push(m, 'error', 6000),
  success: (m) => useToasts.getState().push(m, 'success'),
  info: (m) => useToasts.getState().push(m, 'info'),
  warning: (m) => useToasts.getState().push(m, 'warning', 6000),
}
