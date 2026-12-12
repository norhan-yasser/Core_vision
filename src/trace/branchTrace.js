import { TIMING_RULES } from "../pipeline/index.js";

const TEXT_BASE = TIMING_RULES.textBase;
const hex = (v) => "0x" + (v >>> 0).toString(16).padStart(8, "0");

export function buildBranchTrace(snapshots, program) {
  const trace = [];
  for (const snap of snapshots) {
    const b = snap.branchResolved;
    if (!b) continue;

    const ins = program.instructions[(b.pc - TEXT_BASE) / 4];
    if (!ins || ins.pc !== b.pc) {
      throw new Error(
        `TRACE_ERROR: no instruction at pc ${hex(b.pc)} (cycle ${snap.cycle}); ` +
        "the program must be the same one the pipeline ran"
      );
    }
    const target = ins.targetAddress;

    trace.push({
      n: trace.length + 1,
      pc: b.pc,
      text: ins.text,
      target,
      taken: b.actual,
      op: ins.op,
      cycle: snap.cycle,
      nextPc: b.actual ? target : b.pc + 4,
      backward: target < b.pc,
    });
  }
  return trace;
}

const COMPARED = ["pc", "taken", "target"];
const pick = (t) => (t ? { pc: t.pc, taken: t.taken, target: t.target } : null);

export function compareTraces(pipelineTrace, referenceTrace) {
  const length = Math.max(pipelineTrace.length, referenceTrace.length);
  for (let i = 0; i < length; i++) {
    const actual = pipelineTrace[i];
    const expected = referenceTrace[i];
    if (!actual || !expected || COMPARED.some((k) => actual[k] !== expected[k])) {
      return { match: false, firstMismatch: { n: i + 1, expected: pick(expected), actual: pick(actual) } };
    }
  }
  return { match: true };
}

export function validateTrace(trace, final, referenceTrace) {
  const ok = trace.every((t, i) =>
    t.n === i + 1 && t.nextPc === (t.taken ? t.target : t.pc + 4)
  );
  if (!ok) return false;
  if (final && trace.length !== final.branches) return false;
  if (referenceTrace && !compareTraces(trace, referenceTrace).match) return false;
  return true;
}

export function replayOnPredictor(trace, predictor) {
  let correct = 0;
  for (const t of trace) {
    const predicted = predictor.predict(t.pc, t.target);
    if (predicted === t.taken) correct++;
    predictor.update(t.pc, t.taken);
  }
  return {
    total: trace.length,
    correct,
    accuracy: trace.length ? (correct / trace.length) * 100 : 0,
  };
}
