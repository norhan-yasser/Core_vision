const idx = (pc, size) => (pc >>> 2) % size;
const step = (v, taken, max) => (taken ? Math.min(max, v + 1) : Math.max(0, v - 1));

class Static {
  constructor(type, rule) { this.type = type; this.rule = rule; }
  predict(pc, target) { return this.rule(pc, target); }
  update() {}
  lastIndex() { return null; }
  getState() { return { type: this.type }; }
}

class OneBit {
  constructor({ tableSize = 16 }) { this.table = new Array(tableSize).fill(0); }
  predict(pc) { this.k = idx(pc, this.table.length); return this.table[this.k] === 1; }
  update(pc, taken) { this.table[idx(pc, this.table.length)] = taken ? 1 : 0; }
  lastIndex() { return this.k; }
  getState() { return { type: "oneBit", table: [...this.table] }; }
}

class Counter {
  constructor({ tableSize = 16, counterBits = 2, initialState = 1 }) {
    this.max = 2 ** counterBits - 1;
    this.table = new Array(tableSize).fill(Math.min(initialState, this.max));
  }
  predict(pc) { this.k = idx(pc, this.table.length); return this.table[this.k] > this.max / 2; }
  update(pc, taken) { const k = idx(pc, this.table.length); this.table[k] = step(this.table[k], taken, this.max); }
  lastIndex() { return this.k; }
  getState() { return { type: "twoBit", table: [...this.table] }; }
}

class GShare {
  constructor({ tableSize = 16, historyBits = 4, initialState = 1 }) {
    this.table = new Array(tableSize).fill(initialState);
    this.ghr = 0;
    this.historyBits = historyBits;
    this.mask = (1 << historyBits) - 1;
  }
  index(pc) { return ((pc >>> 2) ^ this.ghr) % this.table.length; }
  predict(pc) { this.k = this.index(pc); return this.table[this.k] >= 2; }
  update(pc, taken) {
    const k = this.index(pc);
    this.table[k] = step(this.table[k], taken, 3);
    this.ghr = ((this.ghr << 1) | (taken ? 1 : 0)) & this.mask;
  }
  lastIndex() { return this.k; }
  getState() { return { type: "gshare", ghr: this.ghr, historyBits: this.historyBits, table: [...this.table] }; }
}

const MAKERS = {
  alwaysTaken: () => new Static("alwaysTaken", () => true),
  alwaysNotTaken: () => new Static("alwaysNotTaken", () => false),
  btfnt: () => new Static("btfnt", (pc, target) => target < pc),
  oneBit: (c) => new OneBit(c),
  twoBit: (c) => new Counter(c),
  gshare: (c) => new GShare(c),
};

export const PREDICTOR_NAMES = Object.keys(MAKERS);

export function createPredictor(name, config = {}) {
  const make = MAKERS[name];
  if (!make) throw new Error(`UNKNOWN_PREDICTOR: ${name}`);
  return make(config);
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
