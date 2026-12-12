import { RegisterFile, Memory, REG_NAMES, executeInstruction } from "../exec/index.js";
import { TIMING_RULES } from "./contracts.js";
import { forwardingUnit } from "./forwarding.js";
import { detectHazard } from "./hazards.js";
import { getControlSignals } from "../control/controlUnit.js";

const TEXT_BASE = TIMING_RULES.textBase;

const WRITES_RD = new Set(["ADD", "ADDU", "SUB", "SUBU", "AND", "OR", "XOR", "NOR"]);
const WRITES_RT = new Set(["ADDI", "ANDI", "ORI", "LUI", "LW"]);
const BRANCHES = new Set(["BEQ", "BNE"]);

function destOf(ins) {
  if (ins.op === "JAL") return 31;
  if (WRITES_RD.has(ins.op)) return ins.rd;
  if (WRITES_RT.has(ins.op)) return ins.rt;
  return null;
}

const isBranch = (ins) => BRANCHES.has(ins.op);
const TN = (b) => (b ? "Taken" : "Not taken");
const hex = (n) => "0x" + (n >>> 0).toString(16).padStart(8, "0");

function slot(latch, valid = true) {
  if (!latch) return null;
  const s = { index: latch.instr.index, text: latch.instr.text, valid };
  if (latch.prediction !== undefined) s.prediction = { taken: latch.prediction };
  return s;
}

export function createPipeline({ program, predictor = null, config = {} }) {
  const instrs = program.instructions;
  const regs = new RegisterFile();
  const memory = new Memory(program.data ?? []);

  let pc = TEXT_BASE;
  let cycle = 0;

  let IF_ID = null, ID_EX = null, EX_MEM = null, MEM_WB = null;

  const snapshots = [];
  const stats = { fetched: 0, retired: 0, flushed: 0, branches: 0, mispredictions: 0, stallCycles: 0 };

  const fetchAt = (addr) => instrs[(addr - TEXT_BASE) / 4] ?? null;
  const predict = (ins) => (predictor ? predictor.predict(ins.pc, ins.targetAddress) : false);

  function isDone() {
    return fetchAt(pc) === null && !IF_ID && !ID_EX && !EX_MEM && !MEM_WB;
  }

  function step() {
    cycle++;
    const events = [];
    const changedRegisters = [];
    let retired = 0;
    let branchResolved = null;
    let flush = null;
    let pendingUpdate = null;
    let redirectPC = null;
    let forwarding = { A: "NONE", B: "NONE" };
    let memoryAccess = null;

    if (MEM_WB) {
      if (MEM_WB.dest !== null && MEM_WB.dest !== 0) {
        regs.write(MEM_WB.dest, MEM_WB.value);
        changedRegisters.push(REG_NAMES[MEM_WB.dest]);
      }
      retired = 1;
      stats.retired++;
      events.push(`${MEM_WB.instr.text} retired`);
    }

    let newMEM_WB = null;
    if (EX_MEM) {
      const ins = EX_MEM.instr;
      let value = EX_MEM.aluResult;
      if (ins.op === "LW") {
        value = memory.loadWord(EX_MEM.memAddress);
        memoryAccess = { type: "read", address: EX_MEM.memAddress, value };
        events.push(`${ins.text}: read ${value} from ${hex(EX_MEM.memAddress)}`);
      } else if (ins.op === "SW") {
        memory.storeWord(EX_MEM.memAddress, EX_MEM.writeData);
        memoryAccess = { type: "write", address: EX_MEM.memAddress, value: EX_MEM.writeData };
        events.push(`${ins.text}: write ${EX_MEM.writeData} to ${hex(EX_MEM.memAddress)}`);
      }
      newMEM_WB = { instr: ins, dest: EX_MEM.dest, value };
    }

    let newEX_MEM = null;
    if (ID_EX) {
      const ins = ID_EX.instr;
      if (config.forwarding !== false) forwarding = forwardingUnit(ID_EX, EX_MEM, MEM_WB);
      const valueFrom = (src, original) =>
        src === "EX_MEM" ? EX_MEM.aluResult : src === "MEM_WB" ? MEM_WB.value : original;
      const a = valueFrom(forwarding.A, ID_EX.valA);
      const b = valueFrom(forwarding.B, ID_EX.valB);
      if (forwarding.A !== "NONE") events.push(`Forward ${REG_NAMES[ins.rs]} from ${forwarding.A.replace("_", "/")} to ALU input A (${ins.text})`);
      if (forwarding.B !== "NONE") events.push(`Forward ${REG_NAMES[ins.rt]} from ${forwarding.B.replace("_", "/")} to ALU input B (${ins.text})`);

      const r = executeInstruction(ins, a, b);
      newEX_MEM = {
        instr: ins,
        dest: ID_EX.dest,
        aluResult: r.aluResult,
        memAddress: r.memAddress,
        writeData: r.writeData,
        isLoad: ins.op === "LW",
      };

      if (isBranch(ins)) {
        const actual = r.branchTaken;
        const predicted = ID_EX.prediction;
        const correct = actual === predicted;
        stats.branches++;
        branchResolved = { pc: ins.pc, predicted, actual, correct };
        pendingUpdate = { pc: ins.pc, actual };
        events.push(`${ins.text} resolved: ${TN(actual)}, predicted ${TN(predicted)}${correct ? "" : " → MISPREDICT"}`);
        if (!correct) {
          stats.mispredictions++;
          redirectPC = actual ? ins.targetAddress : ins.pc + 4;
        }
      }

      if (ins.op === "JR") {
        const target = r.branchTarget;
        events.push(`${ins.text} resolved in EX: jump to ${hex(target)}`);
        if (target !== ins.pc + 4) redirectPC = target;
      }
    }

    const hazard = detectHazard(IF_ID, ID_EX, EX_MEM, config);
    const stall = hazard.stall && redirectPC === null;

    let newID_EX = null;
    if (IF_ID && !stall) {
      const ins = IF_ID.instr;
      newID_EX = {
        instr: ins,
        valA: regs.read(ins.rs ?? 0),
        valB: regs.read(ins.rt ?? 0),
        dest: destOf(ins),
      };
      if (IF_ID.prediction !== undefined) newID_EX.prediction = IF_ID.prediction;
    }

    let newIF_ID = null;
    let IFslot = null;
    if (stall) {
      newIF_ID = IF_ID;
      stats.stallCycles++;
      const held = fetchAt(pc);
      IFslot = held ? { index: held.index, text: held.text, valid: true } : null;
      events.push(hazard.reason === "LOAD_USE"
        ? `Stall: ${hazard.producer.text} loads ${REG_NAMES[hazard.register]}, ${IF_ID.instr.text} needs it → insert 1 bubble`
        : `Stall (forwarding off): ${IF_ID.instr.text} waits for ${REG_NAMES[hazard.register]} from ${hazard.producer.text}`);
    } else {
      const ins = fetchAt(pc);
      if (ins) {
        newIF_ID = { instr: ins };
        stats.fetched++;
        if (isBranch(ins)) {
          const p = predict(ins);
          newIF_ID.prediction = p;
          pc = p ? ins.targetAddress : pc + 4;
          events.push(`${ins.text} fetched → predict ${TN(p)}`);
        } else if (ins.op === "J" || ins.op === "JAL") {
          pc = ins.targetAddress;
          events.push(`${ins.text} fetched → jump to ${hex(ins.targetAddress)} (no penalty)`);
        } else {
          pc += 4;
        }
      }
      IFslot = slot(newIF_ID);
    }

    let IDslot = slot(IF_ID);

    if (redirectPC !== null) {
      const flushedIndexes = [];
      if (newIF_ID) { flushedIndexes.push(newIF_ID.instr.index); IFslot = slot(newIF_ID, false); }
      if (newID_EX) { flushedIndexes.push(newID_EX.instr.index); IDslot = slot(IF_ID, false); }
      newIF_ID = null;
      newID_EX = null;
      pc = redirectPC;
      flushedIndexes.sort((x, y) => x - y);
      stats.flushed += flushedIndexes.length;
      flush = { flushedIndexes };
      events.push(`Flush ${flushedIndexes.length} wrong-path instruction(s), redirect PC to ${hex(redirectPC)}`);
    }

    if (pendingUpdate && predictor) predictor.update(pendingUpdate.pc, pendingUpdate.actual);
    if (flush && predictor) predictor.squash?.();

    const stages = { IF: IFslot, ID: IDslot, EX: slot(ID_EX), MEM: slot(EX_MEM), WB: slot(MEM_WB) };
    const signalsOf = (latch, s) => (latch && s && s.valid !== false ? getControlSignals(latch.instr) : null);

    snapshots.push({
      cycle,
      pc,
      stages,
      stall,
      flush,
      forwarding,
      branchResolved,
      registers: regs.snapshot(),
      changedRegisters,
      memoryAccess,
      predictorState: predictor?.getState?.() ?? {},
      retired,
      events,
      controlSignals: {
        ID: signalsOf(IF_ID, stages.ID),
        EX: signalsOf(ID_EX, stages.EX),
        MEM: signalsOf(EX_MEM, stages.MEM),
        WB: signalsOf(MEM_WB, stages.WB),
      },
    });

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
        memory: memory.snapshot(),
        cycles: cycle,
        retired: stats.retired,
        fetched: stats.fetched,
        flushed: stats.flushed,
        stallCycles: stats.stallCycles,
        branches: stats.branches,
        mispredictions: stats.mispredictions,
      },
    };
  }

  return { step, run, isDone };
}
