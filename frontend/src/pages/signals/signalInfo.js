/**
 * Control-signal documentation (MIPS ISA knowledge, not simulation results).
 * `source`: where the VALUE comes from in a snapshot —
 *   'control'    → snapshot.controlSignals[stage][name]   (optional field, may be missing)
 *   'forwarding' → snapshot.forwarding.A / .B             (EX column)
 *   'stall'      → snapshot.stall                         (ID column)
 *   'flush'      → snapshot.flush                         (ID column)
 * `usedIn`: the stage whose hardware consumes the signal (other stages only carry it along).
 */
export const SIGNAL_COLUMNS = ['ID', 'EX', 'MEM', 'WB']

export const SIGNALS = [
  {
    name: 'RegDst',
    source: 'control',
    usedIn: 'EX',
    meaning: 'Chooses which instruction field names the destination register.',
    whenOne: '1 → rd (R-type such as add, sub). 0 → rt (I-type such as addi, lw). X when nothing is written (sw, branches, j).',
  },
  {
    name: 'RegWrite',
    source: 'control',
    usedIn: 'WB',
    meaning: 'Allows the register file to be written in the write-back stage.',
    whenOne: '1 for instructions that produce a register result: R-type, addi/andi/ori/lui and lw.',
  },
  {
    name: 'ALUSrc',
    source: 'control',
    usedIn: 'EX',
    meaning: 'Chooses the ALU\'s second operand.',
    whenOne: '1 → the sign-extended immediate (addi, lw, sw…). 0 → register rt (R-type, beq/bne).',
  },
  {
    name: 'ALUOp',
    source: 'control',
    usedIn: 'EX',
    meaning: 'Tells the ALU control unit which operation family to perform.',
    whenOne: '00 add (lw, sw, addi) · 01 subtract/compare (beq, bne) · 10 look at the funct field (R-type) · 11 logical immediate (andi, ori, lui) in this simulator.',
    defaultValue: '00',
  },
  {
    name: 'MemRead',
    source: 'control',
    usedIn: 'MEM',
    meaning: 'Reads the data memory at the address computed by the ALU.',
    whenOne: '1 only for lw. A load in EX also triggers the load-use hazard check.',
  },
  {
    name: 'MemWrite',
    source: 'control',
    usedIn: 'MEM',
    meaning: 'Writes register rt into the data memory.',
    whenOne: '1 only for sw.',
  },
  {
    name: 'MemToReg',
    source: 'control',
    usedIn: 'WB',
    meaning: 'Chooses the value written back to the register file.',
    whenOne: '1 → the word loaded from memory (lw). 0 → the ALU result. X when RegWrite = 0.',
  },
  {
    name: 'Branch',
    source: 'control',
    usedIn: 'EX',
    meaning: 'Marks a conditional branch. Together with the comparison it decides Taken / Not taken.',
    whenOne: '1 for beq and bne. Branches resolve in EX in this simulator, so a misprediction costs 2 cycles.',
  },
  {
    name: 'Jump',
    source: 'control',
    usedIn: 'ID',
    meaning: 'Unconditional jump: the next PC is the jump target.',
    whenOne: '1 for j. Jumps are resolved early (in IF/ID), so they cost no extra cycle here.',
  },
  {
    name: 'ForwardA',
    source: 'forwarding',
    usedIn: 'EX',
    meaning: 'Selects ALU input A (register rs).',
    whenOne: 'NONE → value read in ID. EX_MEM → result of the instruction one ahead. MEM_WB → result of the instruction two ahead. EX/MEM wins when both match.',
    defaultValue: 'NONE',
  },
  {
    name: 'ForwardB',
    source: 'forwarding',
    usedIn: 'EX',
    meaning: 'Selects ALU input B (register rt) before the ALUSrc mux.',
    whenOne: 'Same encoding as ForwardA. Also feeds the store data of sw.',
    defaultValue: 'NONE',
  },
  {
    name: 'Stall',
    source: 'stall',
    usedIn: 'ID',
    meaning: 'Hazard detection unit: holds PC and IF/ID and sends a bubble into EX.',
    whenOne: '1 when the instruction in ID needs a register a load in EX has not produced yet (load-use), or any pending result when forwarding is off.',
  },
  {
    name: 'Flush',
    source: 'flush',
    usedIn: 'ID',
    meaning: 'Turns the wrong-path instructions in IF and ID into bubbles.',
    whenOne: '1 in the cycle a branch resolves in EX and the prediction was wrong. The number shows how many instructions were flushed.',
  },
]

/** Default (inactive) value of a signal, used for coloring: 0 unless the signal defines another. */
export const defaultOf = (sig) => sig.defaultValue ?? 0

export const isDontCare = (v) => typeof v === 'string' && /^x+$/i.test(v)
