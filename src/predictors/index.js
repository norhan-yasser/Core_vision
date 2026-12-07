import { createPredictor as createEnginePredictor } from "../../dist/predictors/registry/PredictorFactory.js";
import { getPredictorMetadata } from "../../dist/predictors/registry/PredictorCatalog.js";

const ENGINE_IDS = {
  alwaysTaken: "always-taken",
  alwaysNotTaken: "always-not-taken",
  btfnt: "btfnt",
  oneBit: "one-bit-bht",
  twoBit: "bimodal-2bit",
  gshare: "gshare",
  tournament: "tournament",
};

const DEFAULTS = { tableSize: 16, counterBits: 2, historyBits: 4, initialState: 1 };

export const PREDICTOR_NAMES = Object.keys(ENGINE_IDS);

function engineConfig(name, config) {
  const given = Object.fromEntries(Object.entries(config ?? {}).filter(([, v]) => v !== undefined));
  const base = { ...DEFAULTS, ...given };
  if (name === "oneBit") base.initialState = 0;
  const derived = name === "tournament"
    ? {
        localHistoryEntries: base.tableSize,
        localHistoryBits: base.historyBits,
        localPatternTableSize: 2 ** base.historyBits,
        localCounterBits: base.counterBits + 1,
      }
    : {};
  const merged = { ...derived, ...base };
  const accepted = new Set(getPredictorMetadata(ENGINE_IDS[name]).configSchema.map((field) => field.key));
  return Object.fromEntries(Object.entries(merged).filter(([key]) => accepted.has(key)));
}

function indexOf(debugInfo = {}) {
  return debugInfo.tableIndex
    ?? debugInfo.xorIndex
    ?? (debugInfo.selected === "global" ? debugInfo.globalIndex : debugInfo.localPatternIndex)
    ?? null;
}

const hex = (n) => `0x${(n >>> 0).toString(16).padStart(8, "0")}`;

class EnginePredictor {
  constructor(name, config) {
    this.engine = createEnginePredictor(ENGINE_IDS[name], engineConfig(name, config));
    this.tickets = [];
    this.sequence = 0;
    this.cycle = 0;
    this.k = null;
  }

  predict(pc, target) {
    const branch = {
      pc,
      opcode: "BRANCH",
      targetAddress: target ?? pc + 4,
      fallThroughAddress: pc + 4,
      dynamicId: `branch:${++this.sequence}`,
    };
    const prediction = this.engine.predict(branch);
    this.k = indexOf(prediction.debugInfo);
    this.tickets.push({ branch, prediction });
    return prediction.predictedTaken;
  }

  update(pc, taken) {
    const [oldest, ...younger] = this.tickets;
    if (!oldest || oldest.branch.pc !== pc) {
      throw new Error(`PREDICTOR_ORDER: update for ${hex(pc)} but oldest pending ticket is ${oldest ? hex(oldest.branch.pc) : "none"}`);
    }
    const actualTaken = Boolean(taken);
    const { branch, prediction } = oldest;
    const resolutionCycle = ++this.cycle;
    this.engine.update({ branch, prediction, actualTaken, resolutionCycle });
    this.tickets = younger;
    if (prediction.predictedTaken === actualTaken) return;
    this.engine.recover({
      branchDynamicId: branch.dynamicId,
      actualTaken,
      squashedDynamicIds: younger.map((t) => t.branch.dynamicId),
      recoveryCycle: resolutionCycle,
    });
    this.tickets = [];
  }

  squash() {
    if (this.tickets.length === 0) return;
    this.engine.squash(this.tickets.map((t) => t.branch.dynamicId));
    this.tickets = [];
  }

  lastIndex() {
    return this.k;
  }

  getState() {
    return this.engine.getState();
  }
}

export function createPredictor(name, config = {}) {
  if (!Object.hasOwn(ENGINE_IDS, name)) throw new Error(`UNKNOWN_PREDICTOR: ${name}`);
  return new EnginePredictor(name, config);
}

export function runOnTrace(predictor, trace) {
  const perBranch = [];
  let correct = 0;
  for (const br of trace) {
    const stateBefore = predictor.getState();
    const predicted = predictor.predict(br.pc, br.target);
    const index = predictor.lastIndex();
    predictor.update(br.pc, br.taken);
    const ok = predicted === br.taken;
    if (ok) correct++;
    perBranch.push({ n: br.n, pc: br.pc, predicted, actual: br.taken, correct: ok, index, stateBefore, stateAfter: predictor.getState() });
  }
  const total = trace.length;
  return {
    accuracy: total ? Math.round((10000 * correct) / total) / 100 : 0,
    correct,
    incorrect: total - correct,
    perBranch,
  };
}
