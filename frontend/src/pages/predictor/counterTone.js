/** Side (Taken / Not taken) and strength of a counter value → tone key. */
export function counterTone(value, bits) {
  const max = 2 ** bits - 1
  const half = 2 ** (bits - 1)
  const taken = value >= half
  const strong = value === 0 || value === max
  const weak = value === half || value === half - 1
  if (taken) return strong ? 'takenStrong' : weak ? 'takenWeak' : 'takenMid'
  return strong ? 'ntStrong' : weak ? 'ntWeak' : 'ntMid'
}
