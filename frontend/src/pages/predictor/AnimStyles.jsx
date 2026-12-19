/**
 * Page-local keyframes (≤ 300 ms, replayed only when the data step changes because the animated
 * elements are keyed by step). The global `.no-anim` rule disables them below 150 ms/cycle.
 */
const css = `
@keyframes cv-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
@keyframes cv-pulse {
  0% { box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-highlight) 65%, transparent); }
  100% { box-shadow: 0 0 0 0 transparent; }
}
@keyframes cv-pop { 0% { transform: scale(0.85); opacity: 0.4; } 100% { transform: scale(1); opacity: 1; } }
.cv-draw { stroke-dasharray: 1; stroke-dashoffset: 0; animation: cv-draw 300ms ease-out; }
.cv-pulse { animation: cv-pulse 300ms ease-out; }
.cv-pop { animation: cv-pop 200ms ease-out; transform-box: fill-box; transform-origin: center; }
`

export default function AnimStyles() {
  return <style>{css}</style>
}
