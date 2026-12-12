import { createPipeline } from "../src/pipeline/pipeline.js";
import { createPredictor } from "../src/predictors/index.js";

const BASE = 0x00400000;
const at = (i) => BASE + 4 * i;
const R = { zero: 0, t0: 8, t1: 9, t2: 10, t3: 11, s0: 16 };

const PROGRAMS = {
  nested: {
    title: "Nested loop (inner x4, outer x2)",
    list: [
      { op: "ADDI", rt: R.t2, rs: 0, imm: 0, text: "li   $t2, 0" },
      { op: "ADDI", rt: R.t3, rs: 0, imm: 2, text: "li   $t3, 2" },
      { op: "ADDI", rt: R.t0, rs: 0, imm: 0, text: "li   $t0, 0" },
      { op: "ADDI", rt: R.t1, rs: 0, imm: 4, text: "li   $t1, 4" },
      { op: "ADDI", rt: R.t0, rs: R.t0, imm: 1, text: "addi $t0, $t0, 1" },
      { op: "BNE", rs: R.t0, rt: R.t1, targetAddress: at(4), text: "bne  $t0, $t1, INNER" },
      { op: "ADDI", rt: R.t2, rs: R.t2, imm: 1, text: "addi $t2, $t2, 1" },
      { op: "BNE", rs: R.t2, rt: R.t3, targetAddress: at(2), text: "bne  $t2, $t3, OUTER" },
    ],
    data: [],
  },
  loaduse: {
    title: "Load-use hazard and forwarding",
    list: [
      { op: "LUI", rt: R.s0, imm: 0x1001, text: "lui  $s0, 0x1001" },
      { op: "LW", rt: R.t0, rs: R.s0, imm: 0, text: "lw   $t0, 0($s0)" },
      { op: "ADD", rd: R.t1, rs: R.t0, rt: R.t0, text: "add  $t1, $t0, $t0" },
      { op: "SUB", rd: R.t2, rs: R.t1, rt: R.t0, text: "sub  $t2, $t1, $t0" },
      { op: "SW", rt: R.t2, rs: R.s0, imm: 4, text: "sw   $t2, 4($s0)" },
    ],
    data: [{ address: 0x10010000, value: 21 }],
  },
};

const PREDICTORS = {
  alwaysTaken: () => createPredictor("alwaysTaken", {}),
  alwaysNotTaken: () => createPredictor("alwaysNotTaken", {}),
  twoBit: () => createPredictor("twoBit", {}),
};

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const programName = option("program", "nested");
const predictorName = option("predictor", "twoBit");
const forwarding = option("forwarding", "on") !== "off";

const spec = PROGRAMS[programName];
if (!spec) throw new Error(`Unknown program "${programName}". Use: ${Object.keys(PROGRAMS).join(", ")}`);
if (!PREDICTORS[predictorName]) throw new Error(`Unknown predictor "${predictorName}". Use: ${Object.keys(PREDICTORS).join(", ")}`);

const program = {
  instructions: spec.list.map((ins, i) => ({
    index: i, pc: at(i), line: i + 1,
    rs: null, rt: null, rd: null, imm: null, targetAddress: null,
    ...ins,
  })),
  data: spec.data,
};

const C = { reset: "\x1b[0m", red: "\x1b[31m", green: "\x1b[32m", yellow: "\x1b[33m", magenta: "\x1b[35m", dim: "\x1b[2m", bold: "\x1b[1m" };
const paint = (color, text) => `${C[color]}${text}${C.reset}`;

function buildDiagram(snapshots) {
  const rows = [];
  let prev = { IF: null, ID: null, EX: null, MEM: null, WB: null };
  let prevStall = false;

  const newRow = (slot) => {
    rows.push({ text: slot.text, cells: {} });
    return rows.length - 1;
  };

  for (const s of snapshots) {
    const cur = { IF: null, ID: null, EX: null, MEM: null, WB: null };
    if (s.stages.WB) cur.WB = prev.MEM;
    if (s.stages.MEM) cur.MEM = prev.EX;
    if (s.stages.EX) cur.EX = prevStall ? null : prev.ID;
    if (s.stages.ID) cur.ID = prevStall ? prev.ID : prev.IF;
    if (s.stages.IF) cur.IF = prevStall && prev.IF !== null ? prev.IF : newRow(s.stages.IF);

    for (const stage of ["IF", "ID", "EX", "MEM", "WB"]) {
      const row = cur[stage];
      const slot = s.stages[stage];
      if (row === null || !slot) continue;
      let label = stage;
      let color = null;
      if (!slot.valid) { label = "xx"; color = "red"; }
      else if (stage === "ID" && s.stall) { label = "**"; color = "yellow"; }
      else if (stage === "EX" && s.branchResolved) {
        label = s.branchResolved.correct ? "EX+" : "EX!";
        color = s.branchResolved.correct ? "green" : "red";
      } else if (stage === "EX" && (s.forwarding.A !== "NONE" || s.forwarding.B !== "NONE")) {
        label = "EX>"; color = "magenta";
      }
      rows[row].cells[s.cycle] = { label, color };
    }

    for (const stage of ["IF", "ID"]) if (s.stages[stage] && !s.stages[stage].valid) cur[stage] = null;
    prev = cur;
    prevStall = s.stall;
  }
  return rows;
}

function printDiagram(rows, cycles) {
  const W = 4;
  const nameW = Math.max(...rows.map((r) => r.text.length), 11) + 2;
  let header = "".padEnd(nameW);
  for (let c = 1; c <= cycles; c++) header += String(c).padStart(W - 1).padEnd(W);
  console.log(paint("dim", header));
  for (const r of rows) {
    let line = r.text.padEnd(nameW);
    for (let c = 1; c <= cycles; c++) {
      const cell = r.cells[c];
      const txt = (cell ? cell.label : ".").padEnd(W);
      line += cell?.color ? paint(cell.color, txt) : cell ? txt : paint("dim", txt);
    }
    console.log(line);
  }
  console.log();
  console.log(
    `Legend: ${paint("yellow", "**")} stall   ${paint("red", "xx")} flushed   ` +
    `${paint("magenta", "EX>")} forwarded   ${paint("green", "EX+")} branch correct   ${paint("red", "EX!")} branch mispredicted`,
  );
}

const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function summary(final) {
  const acc = final.branches ? (100 * (final.branches - final.mispredictions)) / final.branches : 0;
  return {
    cycles: final.cycles,
    retired: final.retired,
    CPI: final.retired ? final.cycles / final.retired : 0,
    branches: final.branches,
    mispredictions: final.mispredictions,
    accuracy: acc,
    stalls: final.stallCycles,
    flushed: final.flushed,
  };
}

console.log();
console.log(paint("bold", `Program: ${spec.title}`));
console.log(`Predictor: ${predictorName}   Forwarding: ${forwarding ? "on" : "off"}`);
console.log();

const { snapshots, final } = createPipeline({
  program, predictor: PREDICTORS[predictorName](), config: { forwarding },
}).run();

printDiagram(buildDiagram(snapshots), final.cycles);

const s = summary(final);
console.log();
console.log(paint("bold", "Result"));
console.log(`  Cycles ${s.cycles}   Retired ${s.retired}   CPI ${fmt(s.CPI)}   Stalls ${s.stalls}   Flushed ${s.flushed}`);
if (s.branches) console.log(`  Branches ${s.branches}   Mispredictions ${s.mispredictions}   Accuracy ${fmt(s.accuracy)}%`);
const regs = Object.entries(final.registers).filter(([k, v]) => v !== 0 && k !== "$zero");
console.log(`  Registers: ${regs.map(([k, v]) => `${k}=${v}`).join("  ")}`);
if (Object.keys(final.memory).length) {
  console.log(`  Memory:    ${Object.entries(final.memory).map(([k, v]) => `${k}=${v}`).join("  ")}`);
}

console.log();
console.log(paint("bold", "Compare predictors (same program, same settings)"));
const head = ["Predictor", "Cycles", "CPI", "Mispred", "Accuracy", "Stalls", "Flushed"];
console.log("  " + head.map((h, i) => (i === 0 ? h.padEnd(16) : h.padStart(9))).join(""));
const results = Object.entries(PREDICTORS).map(([name, make]) => {
  const f = createPipeline({ program, predictor: make(), config: { forwarding } }).run().final;
  return { name, ...summary(f) };
});
const best = Math.min(...results.map((r) => r.cycles));
for (const r of results) {
  const cells = [r.name.padEnd(16), String(r.cycles).padStart(9), fmt(r.CPI).padStart(9),
    String(r.mispredictions).padStart(9), `${fmt(r.accuracy)}%`.padStart(9),
    String(r.stalls).padStart(9), String(r.flushed).padStart(9)];
  const line = "  " + cells.join("");
  console.log(r.cycles === best ? paint("green", line) : line);
}
console.log();
