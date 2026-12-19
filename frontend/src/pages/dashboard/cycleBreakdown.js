const isWrongFetch = (slot) => Boolean(slot && slot.valid === false)

function emptySlotCause(snapshots, i) {
  const j = i - 3
  if (j < 0) return 'fill'
  const atId = snapshots[j]
  if (atId.stall) return 'stall'
  if (atId.flush && isWrongFetch(atId.stages?.ID)) return 'mispredict'
  if (atId.stages?.ID) return 'drain'
  const k = j - 1
  if (k < 0) return 'fill'
  const atIf = snapshots[k]
  if (atIf.flush && isWrongFetch(atIf.stages?.IF)) return 'mispredict'
  if (atIf.stages?.IF && !atIf.stall) return 'drain'
  for (let r = k; r <= k + 2 && r < snapshots.length; r++) if (snapshots[r].flush) return 'mispredict'
  return 'drain'
}

export function classifyCycles(snapshots = []) {
  const counts = { total: snapshots.length, useful: 0, fill: 0, stall: 0, mispredict: 0, drain: 0 }
  snapshots.forEach((s, i) => {
    if (s.retired === 1) counts.useful++
    else counts[emptySlotCause(snapshots, i)]++
  })
  return counts
}
