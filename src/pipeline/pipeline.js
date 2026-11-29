// src/pipeline/pipeline.js
// ─────────────────────────────────────────────────────────────
// الخطوة 2 (الجزء الأول): 5 مراحل من غير branches ولا hazards.
// ─────────────────────────────────────────────────────────────
import { RegisterFile, REG_NAMES, executeInstruction } from "./_stubs.js";
import { TIMING_RULES } from "./contracts.js";

const TEXT_BASE = TIMING_RULES.textBase;

// التعليمات اللي بتكتب في register، وبتكتب في أنهي واحد
const WRITES_RD = new Set(["ADD", "ADDU", "SUB", "SUBU", "AND", "OR", "XOR", "NOR"]);
const WRITES_RT = new Set(["ADDI", "ANDI", "ORI", "LW"]);

function destOf(ins) {
  if (WRITES_RD.has(ins.op)) return ins.rd;
  if (WRITES_RT.has(ins.op)) return ins.rt;
  return null;                                   // SW, BEQ, BNE, J, NOP: ما بيكتبوش
}

// شكل التعليمة في الـ snapshot
const slot = (latch) =>
  latch ? { index: latch.instr.index, text: latch.instr.text, valid: true } : null;

export function createPipeline({ program, predictor = null, config = {} }) {
  const instrs = program.instructions;
  const regs = new RegisterFile();

  let pc = TEXT_BASE;
  let cycle = 0;

  // الـ 4 pipeline registers. null = فاضي (bubble)
  let IF_ID = null, ID_EX = null, EX_MEM = null, MEM_WB = null;

  const snapshots = [];
  const stats = { fetched: 0, retired: 0 };

  const fetchAt = (addr) => instrs[(addr - TEXT_BASE) / 4] ?? null;

  function isDone() {
    return fetchAt(pc) === null && !IF_ID && !ID_EX && !EX_MEM && !MEM_WB;
  }

  function step() {
    cycle++;
    const events = [];
    const changedRegisters = [];
    let retired = 0;

    // ── WB (النص الأول من الدورة: كتابة) ─────────────────────
    if (MEM_WB) {
      if (MEM_WB.dest !== null && MEM_WB.dest !== 0) {
        regs.write(MEM_WB.dest, MEM_WB.value);
        changedRegisters.push(REG_NAMES[MEM_WB.dest]);
      }
      retired = 1;
      stats.retired++;
      events.push(`${MEM_WB.instr.text} retired`);
    }

    // ── MEM ───────────────────────────────────────────────────
    let newMEM_WB = null;
    if (EX_MEM) {
      newMEM_WB = { instr: EX_MEM.instr, dest: EX_MEM.dest, value: EX_MEM.aluResult };
    }

    // ── EX ────────────────────────────────────────────────────
    let newEX_MEM = null;
    if (ID_EX) {
      const r = executeInstruction(ID_EX.instr, ID_EX.valA, ID_EX.valB);
      newEX_MEM = { instr: ID_EX.instr, dest: ID_EX.dest, aluResult: r.aluResult };
    }

    // ── ID (النص التاني من الدورة: قراية، بعد ما WB كتب) ─────
    let newID_EX = null;
    if (IF_ID) {
      const ins = IF_ID.instr;
      newID_EX = {
        instr: ins,
        valA: regs.read(ins.rs ?? 0),
        valB: regs.read(ins.rt ?? 0),
        dest: destOf(ins),
      };
    }

    // ── IF ────────────────────────────────────────────────────
    let newIF_ID = null;
    const ins = fetchAt(pc);
    if (ins) {
      newIF_ID = { instr: ins };
      pc += 4;
      stats.fetched++;
    }

    // ── الصورة: كل مرحلة شايلة أنهي تعليمة في الدورة دي ──────
    snapshots.push({
      cycle,
      pc,
      stages: { IF: slot(newIF_ID), ID: slot(IF_ID), EX: slot(ID_EX), MEM: slot(EX_MEM), WB: slot(MEM_WB) },
      stall: false,
      flush: null,
      forwarding: { A: "NONE", B: "NONE" },
      branchResolved: null,
      registers: regs.snapshot(),
      changedRegisters,
      memoryAccess: null,
      predictorState: predictor?.getState?.() ?? {},
      retired,
      events,
    });

    // ── التبديل: كل الـ registers تتحدث مرة واحدة ─────────────
    IF_ID = newIF_ID;
    ID_EX = newID_EX;
    EX_MEM = newEX_MEM;
    MEM_WB = newMEM_WB;

    return snapshots[snapshots.length - 1];
  }

  function run(maxCycles = 10000) {
    while (!isDone()) {
      if (cycle >= maxCycles) throw new Error(`CYCLE_LIMIT: stopped after ${maxCycles} cycles`);
      step();
    }
    return {
      snapshots,
      final: {
        registers: regs.snapshot(),
        memory: {},
        cycles: cycle,
        retired: stats.retired,
        fetched: stats.fetched,
        flushed: 0,
        stallCycles: 0,
      },
    };
  }

  return { step, run, isDone };
}
