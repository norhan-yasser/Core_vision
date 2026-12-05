import { TIMING_RULES } from "../pipeline/contracts.js";

const TEXT_BASE = TIMING_RULES.textBase;

export function buildBranchTrace(snapshots, program) {
  const trace = [];
  for (const snap of snapshots) {
    const b = snap.branchResolved;
    if (!b) continue;

    const ins = program.instructions[(b.pc - TEXT_BASE) / 4];
    const target = ins.targetAddress;

    trace.push({
      seq: trace.length,
      cycle: snap.cycle,
      pc: b.pc,
      opcode: ins.op ?? ins.opcode,
      text: ins.text,
      taken: b.actual,
      targetAddress: target,
      nextPc: b.actual ? target : b.pc + 4,
      backward: target < b.pc,
    });
  }
  return trace;
}

export function validateTrace(trace, final) {
  const ok = trace.every((t, i) =>
    t.seq === i && t.nextPc === (t.taken ? t.targetAddress : t.pc + 4)
  );
  return ok && (final ? trace.length === final.branches : true);
}

export function replayOnPredictor(trace, predictor) {
  let correct = 0;
  for (const t of trace) {
    const predicted = predictor.predict(t.pc, t.targetAddress);
    if (predicted === t.taken) correct++;
    predictor.update(t.pc, t.taken);
  }
  return {
    total: trace.length,
    correct,
    accuracy: trace.length ? (correct / trace.length) * 100 : 0,
  };
}