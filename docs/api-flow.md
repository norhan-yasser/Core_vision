# Frontend ↔ API

The frontend lives in `frontend/`. Every API call goes through `frontend/src/api/client.js`. The backend lives on the `backend/integration` branch (`npm start`, port 3001); its own reference is `docs/API.md` on that branch.

With `VITE_USE_MOCK=true` the app answers from mock JSON in `frontend/src/mocks/`. To use the backend, put `VITE_USE_MOCK=false` and `VITE_API_URL=http://localhost:3001` in `frontend/.env.local`.

The server does all the work in one request and returns everything: every execution step, every pipeline cycle. Play, pause, step, back and reset run in the browser by moving an index over that data, so there are no step endpoints.

## Flow

1. App opens: `GET /api/samples`. The nested-loop sample is loaded into the editor.
2. Compile: `POST /api/compile`. It also runs automatically before a run if the code changed since the last compile.
3. Run, in one of two modes:
   - Trace: `POST /api/run`. Execute once, record every branch outcome, replay each selected predictor on that trace. Gives accuracy.
   - Pipeline: `POST /api/pipeline`. Run the 5-stage pipeline with one predictor. Gives one snapshot per cycle, plus cycles and CPI.
4. Playback: no requests.
5. Compare page: `POST /api/run` and `POST /api/pipeline/compare` in parallel, with the same body.
6. History is kept in the browser's localStorage (source, config, metrics), with no endpoint. Loading an entry repeats step 3 or 5 with the saved source and config.

Changing the config clears the results on screen, so every run is sent with the current config.

## Conventions

- JSON in and out. Successful responses have `ok: true`, except `GET /api/samples`, which returns a bare array.
- `GET /api/health` returns `{ ok: true }`. The UI doesn't call it.
- All numbers are JSON numbers. Addresses are decimal (`4194324`); the UI formats them as hex.
- Registers are numbers 0–31 inside `instructions`, and names (`"$t0"`) in steps and snapshots. Register objects always contain all 32 registers.
- `.text` starts at `0x00400000` (`pc = 0x00400000 + 4 × index`); `.data` starts at `0x10010000`.
- Percentages are 0–100 and can have decimals (`66.67`).
- Enable CORS: the frontend runs on port 5173 and the API on 3001.

### Errors

Any endpoint can return:

```json
{
  "ok": false,
  "error": {
    "code": "COMPILE_ERROR",
    "message": "The program has errors.",
    "details": [{ "line": 3, "message": "Unknown register $t12" }]
  }
}
```

| Code | HTTP | When |
|---|---|---|
| `EMPTY_SOURCE` | 400 | `source` missing or blank |
| `COMPILE_ERROR` | 400 | assembly failed; `details: [{ line, message }]` |
| `RUNTIME_ERROR` | 400 | e.g. unaligned `lw`/`sw` |
| `UNKNOWN_PREDICTOR` | 400 | unknown name, or `predictors` empty / not an array |
| `INVALID_CONFIG` | 400 | `tableSize` not 8/16/32/64, `historyBits` not 1–8, `forwarding` not boolean |
| `STEP_LIMIT` | 400 | `/api/run` went past `maxSteps` |
| `CYCLE_LIMIT` | 400 | pipeline went past `maxCycles` |
| `INVALID_JSON` | 400 | malformed request body |
| `NOT_FOUND` | 404 | unknown route |
| `PIPELINE_MISMATCH` | 500 | pipeline registers differ from the reference execution |
| `INTERNAL_ERROR` | 500 | anything else |
| `NETWORK_ERROR` | — | frontend only: the server can't be reached |

The UI shows `message` in a toast. For `COMPILE_ERROR` and `RUNTIME_ERROR` it also underlines each `details[].line` (1-based) in the editor. `details` is only sent with `COMPILE_ERROR` today (see open points).

## Shared types

Types are written in TypeScript-like notation.

```ts
type Predictor = 'alwaysTaken' | 'alwaysNotTaken' | 'btfnt' | 'oneBit' | 'twoBit' | 'gshare'

Config {
  tableSize: 8 | 16 | 32 | 64
  counterBits: 1 | 2 | 3            // twoBit, gshare (oneBit is always 1 bit)
  historyBits: 1..8                 // gshare
  initialState: 0..2^counterBits-1  // 2 bits: 0 SNT, 1 WNT, 2 WT, 3 ST
  forwarding: boolean
  branchResolution: 'EX'            // fixed for now
}

Instruction {
  index: number                     // 0-based position in the program
  pc: number
  line: number                      // 1-based editor line; la can produce 2 instructions on one line
  source: string                    // as written: "li $t2, 0"
  text: string                      // real instruction: "addi $t2, $zero, 0"
  op: 'ADD' | 'ADDI' | 'SUB' | 'AND' | 'OR' | 'XOR' | 'NOR' | 'ANDI' | 'ORI' | 'LUI'
    | 'LW' | 'SW' | 'BEQ' | 'BNE' | 'J' | 'JAL' | 'JR' | 'NOP'
  rs: number | null                 // 0..31
  rt: number | null
  rd: number | null
  imm: number | null
  targetAddress: number | null      // branches and jumps
  fromPseudo: boolean               // expanded from li or la
}

Registers = { [name: string]: number }   // "$zero" ... "$ra", all 32

PredictorState =
  | { type: 'alwaysTaken' | 'alwaysNotTaken' | 'btfnt' }
  | { type: 'oneBit' | 'twoBit', table: number[] }   // tableSize counters
  | { type: 'gshare', ghr: number, historyBits: number, table: number[] }
```

A counter predicts taken when its value is at least `2^(bits-1)`. The UI highlights table entry `(pc >> 2) mod tableSize`, or `((pc >> 2) XOR ghr) mod tableSize` for gshare.

## Endpoints

### GET /api/samples

```ts
{ id: string, name: string, description: string, source: string }[]
```

Expected samples: Simple loop, Conditional branches, Nested loops (`id: "nested-loop"`, selected on startup), Alternating pattern, Data hazard, Load-use hazard, Branch misprediction.

### POST /api/compile

Request: `{ source: string }`

```ts
{
  ok: true
  instructions: Instruction[]
  symbols: { [label: string]: number }   // text and data labels, e.g. { "OUTER": 4194312, "INNER": 4194320 }
  data: { address: number, value: number, label: string | null }[]   // initial .data words; label only on a label's first word
  stats: { instructions: number, labels: number }
}
```

### POST /api/run (trace mode)

Request: `{ source: string, predictors: Predictor[], config: Config, maxSteps?: number }`. `predictors` needs at least one entry, otherwise `UNKNOWN_PREDICTOR`. `maxSteps` defaults to 10000; the frontend doesn't send it.

```ts
{
  ok: true
  program: { instructions: Instruction[] }
  execution: {
    instructionsExecuted: number
    steps: Step[]                       // one per executed instruction
    finalRegisters: Registers           // all 32; the UI lists only the non-zero ones
  }
  trace: { n: number, pc: number, text: string, target: number, taken: boolean }[]   // every executed branch, n from 1
  results: PredictorResult[]            // same order as the request's predictors
  ranking: Predictor[]                  // best accuracy first
  winner: Predictor                     // ranking[0]
}

Step {
  i: number                             // 0-based
  index: number                         // instruction executed
  pc: number
  text: string
  changedRegister: string | null        // "$t2"
  value: number | null                  // its new value
  branch: { n, taken, a, b } | null     // a, b = the rs and rt values that were compared
  registers: Registers                  // after this step
}

PredictorResult {
  predictor: Predictor
  accuracy: number
  correct: number
  incorrect: number
  perBranch: {                          // one per trace entry
    n: number
    pc: number
    predicted: boolean
    actual: boolean
    correct: boolean
    index: number | null                // table entry used; null for static predictors
    stateBefore: PredictorState
    stateAfter: PredictorState
  }[]
}
```

A program without branches returns `trace: []` and an empty `perBranch`; the UI shows accuracy as "—".

Example: the first branch of the nested loop is step 5:

```json
{ "i": 5, "index": 5, "pc": 4194324, "text": "bne $t0, $t1, INNER", "changedRegister": null, "value": null,
  "branch": { "n": 1, "taken": true, "a": 1, "b": 4 }, "registers": { "$zero": 0, "...": 0 } }
```

### POST /api/pipeline

Request: `{ source: string, predictor: Predictor, config: Config, maxCycles: number }`. The frontend sends `maxCycles: 10000`; going over returns `CYCLE_LIMIT`.

```ts
{
  ok: true
  program: { instructions: Instruction[] }
  snapshots: Snapshot[]                 // snapshots[k].cycle === k + 1
  metrics: Metrics
  final: {                              // not used by the UI yet
    registers: Registers
    memory: { [address: string]: number }   // hex keys: { "0x10010000": 3 }
    cycles, retired, fetched, flushed, stallCycles, branches, mispredictions: number
  }
  check: { matchesReference: boolean }  // always true on success; a mismatch comes back as PIPELINE_MISMATCH (500)
}

Metrics {
  totalCycles: number                   // === snapshots.length
  retiredInstructions: number
  fetched: number                       // includes wrong-path fetches
  flushedInstructions: number
  stallCycles: number
  CPI: number                           // totalCycles / retired, 2 decimals
  IPC: number                           // retired / totalCycles, 2 decimals
  branches: number
  mispredictions: number
  accuracy: number                      // 0–100
  mispredictionRate: number             // 0–100
}

Snapshot {
  cycle: number                         // starts at 1
  pc: number                            // next PC to fetch
  stages: { IF, ID, EX, MEM, WB }       // each Stage | null; null = bubble
  stall: boolean                        // instruction in ID waits; IF and ID hold, EX gets a bubble next cycle
  flush: { flushedIndexes: number[] } | null   // flushed this cycle, ID first then IF
  forwarding: { A, B }                  // each 'NONE' | 'EX_MEM' | 'MEM_WB' (ALU input muxes in EX)
  branchResolved: { pc, predicted, actual, correct } | null   // branch resolved in EX this cycle
  registers: Registers                  // after this cycle's write-back
  changedRegisters: string[]            // written this cycle
  memoryAccess: { type: 'read' | 'write', address: number, value: number } | null
  predictorState: PredictorState        // after this cycle's update
  retired: 0 | 1                        // an instruction finished WB ("Step instruction" stops here)
  events: string[]                      // plain sentences for the "Why?" panel
  controlSignals?: object               // optional, see open points
}

Stage {
  index: number
  text: string
  valid: boolean                        // false = flushed in this cycle
  prediction?: { taken: boolean }       // branches only, while in IF, ID or EX
}
```

Timing the UI assumes (from `docs/pipeline-contracts.md` on the `backend/integration` branch):
- Branches are predicted in IF and resolved in EX; a mispredict flushes 2 instructions.
- A load-use hazard costs 1 stall cycle.
- EX/MEM forwarding wins over MEM/WB, and `$zero` is never forwarded.

Example: cycle 8 of the nested loop with the 2-bit predictor. The inner `bne` is predicted not taken, resolves taken, and the two wrong-path instructions are flushed:

```json
{
  "cycle": 8,
  "pc": 4194320,
  "stages": {
    "IF":  { "index": 7, "text": "bne $t2, $t3, OUTER", "valid": false, "prediction": { "taken": false } },
    "ID":  { "index": 6, "text": "addi $t2, $t2, 1", "valid": false },
    "EX":  { "index": 5, "text": "bne $t0, $t1, INNER", "valid": true, "prediction": { "taken": false } },
    "MEM": { "index": 4, "text": "addi $t0, $t0, 1", "valid": true },
    "WB":  { "index": 3, "text": "addi $t1, $zero, 4", "valid": true }
  },
  "stall": false,
  "flush": { "flushedIndexes": [6, 7] },
  "forwarding": { "A": "EX_MEM", "B": "MEM_WB" },
  "branchResolved": { "pc": 4194324, "predicted": false, "actual": true, "correct": false },
  "registers": { "$zero": 0, "...": 0, "$t0": 0, "$t1": 4, "$t2": 0, "$t3": 2 },
  "changedRegisters": ["$t1"],
  "memoryAccess": null,
  "predictorState": { "type": "twoBit", "table": [1,1,1,1,1,2,1,1,1,1,1,1,1,1,1,1] },
  "retired": 1,
  "events": [
    "Forward $t0 from EX/MEM and $t1 from MEM/WB to bne",
    "bne resolved: 1 ≠ 4 → Taken, predicted Not taken → MISPREDICT",
    "Flush 2 wrong-path instructions, redirect PC to INNER",
    "Predictor entry 5: WNT → WT",
    "addi $t1 retired: $t1 = 4"
  ]
}
```

Metrics for that whole run: `totalCycles 38, retiredInstructions 26, fetched 34, flushedInstructions 8, stallCycles 0, CPI 1.46, IPC 0.68, branches 10, mispredictions 5, accuracy 50, mispredictionRate 50`.

### POST /api/pipeline/compare

Request: `{ source: string, predictors: Predictor[], config: Config, maxCycles?: number }`. The Compare page sends the same body to `/api/run` at the same time. `maxCycles` defaults to 10000; the frontend doesn't send it.

```ts
{
  ok: true
  results: { predictor: Predictor, metrics: Metrics }[]   // no snapshots
  winner: Predictor                     // fewest totalCycles; on a tie, the first in request order
}
```

The UI only displays `winner`; it doesn't recompute it.

## Open points

These are on the backend side.

1. **`controlSignals` isn't sent yet.** The Signals page expects:
   ```json
   { "ID": { "RegDst": 1, "RegWrite": 1, "ALUSrc": 0, "ALUOp": "10", "MemRead": 0, "MemWrite": 0,
             "MemToReg": 0, "Branch": 0, "Jump": 0 },
     "EX": { "...": 0 }, "MEM": { "...": 0 }, "WB": null }
   ```
   Values are `0`, `1` or `"X"`, `ALUOp` is `"00" | "01" | "10" | "11" | "XX"`, and a stage is `null` when it is empty or flushed. Without the field the page shows "Control signals not available yet". The backend's test that checks the exact snapshot fields (`tests/pipeline.step6.test.js`) needs updating when this is added.
2. **`RUNTIME_ERROR` has no `details`.** Adding `details: [{ line, message }]` (the instruction's `line`) lets the editor underline the failing line instead of only showing a toast.
