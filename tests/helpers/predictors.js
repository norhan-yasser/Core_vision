export class AlwaysTaken {
  predict() { return true; }
  update() {}
  getState() { return { type: "alwaysTaken" }; }
}

export class AlwaysNotTaken {
  predict() { return false; }
  update() {}
  getState() { return { type: "alwaysNotTaken" }; }
}

export class TwoBit {
  constructor(size = 16, init = 1) { this.table = new Array(size).fill(init); }
  index(pc) { return (pc >>> 2) % this.table.length; }
  predict(pc) { return this.table[this.index(pc)] >= 2; }
  update(pc, taken) {
    const k = this.index(pc);
    this.table[k] = taken ? Math.min(3, this.table[k] + 1) : Math.max(0, this.table[k] - 1);
  }
  getState() { return { type: "twoBit", table: [...this.table] }; }
}
