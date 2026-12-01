// Pure display helpers. They format values that come from the data; they never invent values.

/** 0x00400014 — addresses always shown as 8-digit hex. */
export function hex(value, pad = 8) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return '0x' + (Number(value) >>> 0).toString(16).toUpperCase().padStart(pad, '0')
}

/** Register / memory word in hex (two's complement) or signed decimal. */
export function word(value, base = 'dec') {
  if (value === null || value === undefined) return '—'
  return base === 'hex' ? hex(value, 8) : String(value | 0)
}

/** Number with up to `digits` decimals, '—' when missing. */
export function num(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  const n = Number(value)
  return Number.isInteger(n) ? String(n) : n.toFixed(digits).replace(/\.?0+$/, '')
}

/** Percentage (value already 0–100). */
export function pct(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return `${num(value, digits)}%`
}

export const TN = (taken) => (taken === null || taken === undefined ? '—' : taken ? 'T' : 'NT')
export const takenWord = (taken) => (taken ? 'Taken' : 'Not taken')

export function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return iso
  }
}

/** First non-empty, non-comment line of a program — used as a short program title. */
export function firstLine(source = '') {
  const line = source
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#'))
  return line ?? '(empty program)'
}

export const cx = (...parts) => parts.filter(Boolean).join(' ')
