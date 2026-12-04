# Pipeline contracts

## 1. From the Parser: `program.instructions[i]`

| Field | Type | Notes |
|---|---|---|
| `index` | number | 0, 1, 2 ... |
| `pc` | number | `0x00400000 + 4 * index` |
| `line` | number | source line in the editor |
| `text` | string | assembled text, e.g. `addi $t0, $t0, 1` |
| `op` | string | `ADD ADDI SUB AND OR XOR NOR ANDI ORI LUI LW SW BEQ BNE J JAL JR NOP` |
| `rs`, `rt`, `rd` | number or null | register **numbers** 0..31 |
| `imm` | number or null | |
| `targetAddress` | number or null | branches and jumps |

## 2. From the Exec Engine

- `new RegisterFile()` → `read(n)`, `write(n, v)`, `snapshot()`
- `new Memory(dataSegment)` → `loadWord(addr)`, `storeWord(addr, v)`, `snapshot()`
- `executeInstruction(instr, valA, valB)` → `{ aluResult, branchTaken, branchTarget, memAddress, writeData }`
  **Pure: it must not write any register or memory.**
- `execute(program)` → `{ finalRegisters, finalMemory, trace, instructionsExecuted }` (reference result)

## 3. From the Predictor

- `predict(pc, targetAddress)` → boolean
- `update(pc, actualTaken)`
- `getState()` → object for display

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

### Final

`{ registers, memory, cycles, retired, fetched, flushed, stallCycles }`

## 5. Timing rules

- Branches resolve in **EX**: a misprediction flushes 2 instructions (2-cycle penalty).
- Register file: write in the first half of the cycle, read in the second half.
- Prediction happens in **IF** (pre-decode).
- `J` / `JAL` resolve in IF (no penalty); `JR` resolves in EX (flush like a branch).
- Load-use: 1 stall cycle, then forward from MEM/WB.
- Forwarding: EX/MEM has priority over MEM/WB; never forward `$zero`.
- Program ends when the PC is past the last instruction and all pipeline registers are empty.
- `.text` starts at `0x00400000`, `.data` at `0x10010000`.
