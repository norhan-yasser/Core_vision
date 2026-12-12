# Pipeline contracts

## 1. From the Parser: `program.instructions[i]`

| Field | Type | Notes |
|---|---|---|
| `index` | number | 0, 1, 2 ... |
| `pc` | number | `0x00400000 + 4 * index` |
| `line` | number | source line in the editor |
| `source` | string | the line as the user wrote it (spaces collapsed), e.g. `li $t2, 0` |
| `text` | string | the real instruction after pseudo expansion, e.g. `addi $t2, $zero, 0` |
| `op` | string | `ADD ADDI SUB AND OR XOR NOR ANDI ORI LUI LW SW BEQ BNE J JAL JR NOP` |
| `rs`, `rt`, `rd` | number or null | register **numbers** 0..31 |
| `imm` | number or null | |
| `targetAddress` | number or null | branches and jumps |
| `fromPseudo` | boolean | `true` when the instruction comes from a pseudo-instruction (`li`, `la`, `move`, `nop`) |
| `format` | string (optional) | `R`, `I` or `J` |
| `target` | string or null (optional) | label name for branches and jumps, e.g. `INNER` |

A pseudo-instruction that expands to several instructions (e.g. `la`) gives each one its own `text`; they all share the same `source` and `line`.

## 2. From the Exec Engine

- `new RegisterFile()` → `read(n)`, `write(n, v)`, `snapshot()`
  `read` must get a register number: pass `ins.rs ?? 0` / `ins.rt ?? 0`, never `null`.
- `new Memory(dataSegment)` → `loadWord(addr)`, `storeWord(addr, v)`, `snapshot()`
- `executeInstruction(instr, valA, valB)` → `{ aluResult, branchTaken, branchTarget, memAddress, writeData }`
  **Pure: it must not write any register or memory.**
- `execute(program, maxSteps)` → `{ instructionsExecuted, steps, trace, finalRegisters, finalMemory }` (reference result)
  Each step also has `memoryAccess`: `{ type, address, value }` or `null`.

## 3. From the Predictor

- `predict(pc, targetAddress)` → boolean
- `update(pc, actualTaken)`
- `getState()` → object for display
- `squash()` (optional): the pipeline calls `predictor.squash?.()` after every flush (misprediction or `jr`), after `update`.
  At that point every prediction still waiting for `update` is on the wrong path: cancel all of them and restore any history to what it was before they were predicted.

## 4. From the Pipeline to the Backend

```
createPipeline({ program, predictor, config }) → { step(), run(maxCycles), isDone() }
run() → { snapshots, final }
config = { forwarding: true, branchResolution: "EX" }
```

### Snapshot (one per cycle)

| Field | Meaning |
|---|---|
| `cycle` | starts at 1 |
| `pc` | next PC to fetch |
| `stages` | `{ IF, ID, EX, MEM, WB }`, each `{ index, text, valid, prediction? }` or `null` (bubble) |
| `stall` | boolean |
| `flush` | `{ flushedIndexes }` or `null` |
| `forwarding` | `{ A, B }`, each `NONE`, `EX_MEM` or `MEM_WB` |
| `branchResolved` | `{ pc, predicted, actual, correct }` or `null` |
| `registers` | all registers after this cycle's WB |
| `changedRegisters` | names written this cycle |
| `memoryAccess` | `{ type, address, value }` or `null` |
| `predictorState` | from `predictor.getState()` |
| `retired` | 0 or 1 |
| `events` | sentences for the "Why?" panel |
| `controlSignals` | `{ ID, EX, MEM, WB }`, each `getControlSignals(instr)` from `src/control/controlUnit.js` for the instruction in that stage (`RegDst RegWrite ALUSrc ALUOp MemRead MemWrite MemToReg Branch Jump`), or `null` when the stage is a bubble or flushed |

### Final

`{ registers, memory, cycles, retired, fetched, flushed, stallCycles, branches, mispredictions }`

## 5. Timing rules

- Branches resolve in **EX**: a misprediction flushes 2 instructions (2-cycle penalty).
- Register file: write in the first half of the cycle, read in the second half.
- Prediction happens in **IF** (pre-decode).
- `J` / `JAL` resolve in IF (no penalty); `JR` resolves in EX (flush like a branch).
- Load-use: 1 stall cycle, then forward from MEM/WB.
- Forwarding: EX/MEM has priority over MEM/WB; never forward `$zero`.
- Program ends when the PC is past the last instruction and all pipeline registers are empty.
- `.text` starts at `0x00400000`, `.data` at `0x10010000`.
