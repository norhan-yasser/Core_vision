# CoreVision — Instruction Execution Module

This folder implements **Member 2 (Instruction Execution / Datapath & Reference Simulator)** in JavaScript (ESM) for the **CoreVision MIPS Branch Prediction Simulator**, aligned with:
- `docs/pipeline-contracts.md`
- `docs/backend-guide.md`
- `docs/api-flow.md`
- `Datapath & Reference Simulator.pdf`

## Files

- `src/registerFile.js` — `RegisterFile` (32 signed 32-bit registers via `Int32Array`, `$zero` write protection, changed-register tracking, `snapshot()`, `REG_NAMES`).
- `src/alu.js` — `alu(op, a, b, shamt)` plus `signExt16` and `zeroExt16` immediate helpers.
- `src/memory.js` — `Memory` (sparse word `Map`, 4-byte alignment validation throwing `RUNTIME_ERROR`, `.data` loading, `lastAccess` tracking, hex-keyed `snapshot()`).
- `src/execute.js` — Pure `executeInstruction(instr, valA, valB)` shared by both the Reference Simulator and the 5-stage Pipeline EX stage. Never mutates registers or memory.
- `src/referenceSim.js` — Sequential golden reference simulator exported as `execute(program, maxStepsOrOptions)` and `runReference(program, options)`.
- `src/index.js` — Public module entry point re-exporting all contracts.
- `tests/*.test.js` — Unit tests using Node's built-in `node:test` runner.

## Running Tests

```bash
npm test
```

## Integrating with Pipeline & Backend

In `src/pipeline/pipeline.js`:
```js
import { RegisterFile, Memory, REG_NAMES, executeInstruction } from "../../Instruction_excution/src/index.js";
```

In `src/server/handlers.js`:
```js
import { execute } from "../../Instruction_excution/src/index.js";
```
