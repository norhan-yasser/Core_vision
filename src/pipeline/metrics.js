const round2 = (x) => Math.round(x * 100) / 100;

export function computeMetrics({ snapshots, final }) {
  const totalCycles = snapshots.length;
  const retiredInstructions = snapshots.reduce((n, s) => n + s.retired, 0);
  const stallCycles = snapshots.filter((s) => s.stall).length;
  const flushedInstructions = snapshots.reduce((n, s) => n + (s.flush ? s.flush.flushedIndexes.length : 0), 0);
  const resolved = snapshots.filter((s) => s.branchResolved).map((s) => s.branchResolved);
  const branches = resolved.length;
  const mispredictions = resolved.filter((b) => !b.correct).length;

  return {
    totalCycles,
    retiredInstructions,
    fetched: final.fetched,
    flushedInstructions,
    stallCycles,
    CPI: retiredInstructions ? round2(totalCycles / retiredInstructions) : 0,
    IPC: totalCycles ? round2(retiredInstructions / totalCycles) : 0,
    branches,
    mispredictions,
    accuracy: branches ? round2((100 * (branches - mispredictions)) / branches) : 0,
    mispredictionRate: branches ? round2((100 * mispredictions) / branches) : 0,
  };
}
