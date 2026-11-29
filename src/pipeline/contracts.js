// src/pipeline/contracts.js
// ─────────────────────────────────────────────────────────────
// العقود (Contracts) بين الـ Pipeline وباقي الفريق.
// أي تغيير هنا لازم الفريق كله يوافق عليه.
// ─────────────────────────────────────────────────────────────

/**
 * ===== 1) اللي الـ Pipeline بياخده من الـ Parser =====
 * program.instructions[i]:
 * @typedef {Object} Instruction
 * @property {number} index          ترتيب التعليمة (0, 1, 2 ...)
 * @property {number} pc             العنوان (0x00400000 + 4*index)
 * @property {number} line           رقم السطر في الـ Editor
 * @property {string} text           النص بعد الـ assembling: "addi $t0, $t0, 1"
 * @property {string} op             "ADD" | "ADDI" | "SUB" | "AND" | "OR" | "XOR" | "NOR" |
 *                                   "ANDI" | "ORI" | "LW" | "SW" | "BEQ" | "BNE" |
 *                                   "J" | "JAL" | "JR" | "NOP"
 * @property {number|null} rs        رقم الـ register (0..31)
 * @property {number|null} rt
 * @property {number|null} rd
 * @property {number|null} imm
 * @property {number|null} targetAddress   للـ branches والـ jumps
 */

/**
 * ===== 2) اللي الـ Pipeline بياخده من الـ Exec Engine =====
 * - new RegisterFile()   → read(n), write(n, v), snapshot()
 * - new Memory(dataSegment) → loadWord(addr), storeWord(addr, v), snapshot()
 * - executeInstruction(instr, valA, valB) → ExecResult   (pure: ما بتغيّرش أي state)
 * - execute(program) → { finalRegisters, finalMemory, trace, instructionsExecuted }   (الـ Reference)
 *
 * @typedef {Object} ExecResult
 * @property {number}  aluResult
 * @property {boolean} branchTaken
 * @property {number|null} branchTarget
 * @property {number|null} memAddress
 * @property {number|null} writeData   القيمة اللي sw هتكتبها
 */

/**
 * ===== 3) اللي الـ Pipeline بياخده من الـ Predictor =====
 * predictor.predict(pc, targetAddress) → boolean
 * predictor.update(pc, actualTaken)
 * predictor.getState() → object (للعرض)
 */

/**
 * ===== 4) اللي الـ Pipeline بيطلّعه للـ Backend =====
 * createPipeline({ program, predictor, config }) → { step(), run(maxCycles), isDone() }
 * run() → { snapshots: Snapshot[], final: Final }
 *
 * config = { forwarding: true, branchResolution: "EX" }
 *
 * @typedef {Object} StageSlot      تعليمة في مرحلة، أو null لو bubble
 * @property {number}  index
 * @property {string}  text
 * @property {boolean} valid        false = اتعملها flush
 * @property {{taken:boolean}} [prediction]   للـ branch بس
 *
 * @typedef {Object} Snapshot
 * @property {number} cycle                          يبدأ من 1
 * @property {number} pc                             الـ PC اللي هيتجاب في الدورة الجاية
 * @property {{IF:StageSlot|null, ID:StageSlot|null, EX:StageSlot|null, MEM:StageSlot|null, WB:StageSlot|null}} stages
 * @property {boolean} stall
 * @property {{flushedIndexes:number[]}|null} flush
 * @property {{A:"NONE"|"EX_MEM"|"MEM_WB", B:"NONE"|"EX_MEM"|"MEM_WB"}} forwarding
 * @property {{pc:number, predicted:boolean, actual:boolean, correct:boolean}|null} branchResolved
 * @property {Object<string, number>} registers       بعد WB بتاعة الدورة دي
 * @property {string[]} changedRegisters
 * @property {{type:"read"|"write", address:number, value:number}|null} memoryAccess
 * @property {Object} predictorState
 * @property {number} retired                         0 أو 1
 * @property {string[]} events                        جمل بالإنجليزي للـ "Why?" panel
 *
 * @typedef {Object} Final
 * @property {Object<string, number>} registers
 * @property {Object<string, number>} memory
 * @property {number} cycles
 * @property {number} retired
 * @property {number} fetched
 * @property {number} flushed
 * @property {number} stallCycles
 */

// ===== قواعد التوقيت (Timing rules) =====
export const TIMING_RULES = Object.freeze({
  branchResolution: "EX",          // التنبؤ الغلط = flush لتعليمتين = penalty دورتين
  registerFile: "write-first-half, read-second-half", // مفيش hazard بين WB و ID
  predictionStage: "IF",           // pre-decode: بنعرف إنها branch وعنوانها في IF
  jumps: "J/JAL resolved in IF (no penalty); JR resolved in EX (flush like a branch)",
  loadUse: "1 stall cycle, then forward from MEM/WB",
  forwarding: "EX/MEM → EX has priority over MEM/WB → EX; never forward $zero",
  termination: "PC past last instruction AND all pipeline registers empty",
  textBase: 0x00400000,
  dataBase: 0x10010000,
});
