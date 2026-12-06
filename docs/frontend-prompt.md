# Frontend build prompt — MIPS Branch Prediction & Pipeline Simulator

You are building the complete frontend of an educational web app that simulates a MIPS processor with a 5-stage pipeline and compares branch prediction algorithms.

The backend and the simulation engine are being built **in parallel** by other team members. You must **not wait for them**. Build every screen now against **mock data** that follows the exact contracts in this document. When the backend is ready, switching from mock to real must be a one-line change.

---

## 1. Tech stack (required)

- React (Vite), **JavaScript** (not TypeScript)
- Tailwind CSS
- Zustand for global state
- Recharts for charts
- React Router for pages
- CodeMirror 6 (`@uiw/react-codemirror`) for the assembly editor
- No database. History is stored in `localStorage` with JSON export / import.

---

## 2. The golden rule

**Every number, color, highlight and animation on screen must come from the data** (API responses or mock files). No hardcoded results, no fake animations. If a value is missing in the data, show an empty state, not a made-up number.

---

## 3. What the app does (user flow)

1. User writes MIPS assembly (or picks a sample program).
2. **Compile** → the code is checked and turned into structured instructions (or errors with line numbers).
3. **Run** has two modes, both called from the toolbar:
   - **Trace mode** (`/api/run`): the program is executed once, every branch outcome is recorded into a *branch trace*, and several predictors are replayed on the same trace → accuracy comparison.
   - **Pipeline mode** (`/api/pipeline`): the program runs on a 5-stage pipeline (IF, ID, EX, MEM, WB) cycle by cycle with one predictor → one *snapshot* per cycle + real cycles / CPI / IPC.
4. The user steps through the results (cycle by cycle or instruction by instruction), watches the pipeline, the datapath, the predictor tables and the control signals, then compares predictors.

**Important:** Play, Pause, Step, Back and Speed are **100% client-side**. The server returns all snapshots / steps at once; the frontend only moves an index (`currentCycle` / `currentStep`). There are no step endpoints.

---

## 4. App shell (present on every page)

```
┌────────────────────────────────────────────────────────────────────────┐
│ Toolbar: [Compile] [Run ▾ Trace | Pipeline] [Pause/Resume] [◀ Back]     │
│          [Step cycle] [Step instruction] [Reset]  Speed ━━●━━  [⚙ Config]│
├────────────┬───────────────────────────────────────────┬───────────────┤
│ Sidebar    │                                           │ Right panel   │
│ Dashboard  │            Current page                   │ (collapsible) │
│ Editor     │                                           │ Registers     │
│ Execution  │                                           │ Memory        │
│ Predictor  │                                           │               │
│ Pipeline   │                                           │               │
│ Datapath   │                                           │               │
│ Signals    │                                           │               │
│ Compare    │                                           │               │
│ History    │                                           │               │
├────────────┴───────────────────────────────────────────┴───────────────┤
│ Status bar: Cycle 7 / 31 · Paused · Predictor: 2-bit · Forwarding ON    │
└────────────────────────────────────────────────────────────────────────┘
```

### Toolbar behavior
| Button | Action |
|---|---|
| Compile | `POST /api/compile`. On success → status `compiled`, show instruction count. On error → mark lines in the editor. |
| Run ▾ | Dropdown: **Trace** (`POST /api/run`) or **Pipeline** (`POST /api/pipeline`). Store the response, set index to the first step/cycle. |
| Pause / Resume | Toggle auto-play (`setInterval` with `speed` ms). |
| Back | Index − 1. |
| Step cycle | Index + 1 (pipeline mode). In trace mode it steps one executed instruction. |
| Step instruction | Pipeline mode: advance until the next snapshot with `retired === 1`. Make the difference with Step cycle clear (two separate buttons with tooltips). |
| Reset | Index back to the first cycle. Keep the results. |
| Speed | Slider 100–1500 ms per cycle. Below 150 ms, turn off animations and just render states. |
| ⚙ Config | Opens a drawer (section 6). |

Disable nothing silently: if a button can't act (e.g. Step with no results), show a short tooltip reason.

### Status bar
Shows: current cycle / total, status (`idle | compiled | running | paused | finished | error`), predictor name, forwarding on/off.

### Right panel (Registers + Memory) — collapsible
- **Registers:** 32 rows (name, number, value). Toggle hex / decimal. Registers listed in `changedRegisters` of the current snapshot glow for ~800 ms.
- **Memory:** table of the addresses present in the data (`.data` words + any written address). Highlight `memoryAccess` of the current snapshot: blue for read, orange for write.

---

## 5. Global state (Zustand store)

```js
{
  source: "",                 // editor text
  status: "idle",             // idle | compiled | running | paused | finished | error
  mode: "pipeline",           // "trace" | "pipeline"
  compileResult: null,        // response of /api/compile
  errors: [],                 // [{ line, message }]
  runResult: null,            // response of /api/run       (trace mode)
  pipelineResult: null,       // response of /api/pipeline  (pipeline mode)
  compareResult: null,        // response of /api/pipeline/compare
  currentCycle: 0,            // index into pipelineResult.snapshots
  currentStep: 0,             // index into runResult.execution.steps
  currentBranch: 0,           // index into runResult.trace (Predictor page)
  speed: 500,
  config: {
    predictor: "twoBit",
    predictors: ["alwaysTaken", "alwaysNotTaken", "btfnt", "oneBit", "twoBit", "gshare", "tournament"],
    tableSize: 16,
    counterBits: 2,
    historyBits: 4,
    initialState: 1,
    forwarding: true,
    branchResolution: "EX"
  },
  highlightIndex: null,       // instruction index hovered anywhere (linked views)
  // actions
  compile(), runTrace(), runPipeline(), comparePipeline(),
  play(), pause(), back(), stepCycle(), stepInstruction(), reset(),
  setSpeed(ms), setConfig(partial), setHighlight(index)
}
```

`currentSnapshot` = `pipelineResult.snapshots[currentCycle]` (selector, not stored).

**Changing any config value resets results** (clear `runResult`, `pipelineResult`, `compareResult`, indices to 0, status `compiled` if compiled).

---

## 6. Config drawer

| Field | Control | Values | Notes |
|---|---|---|---|
| Predictor (pipeline mode) | select | alwaysTaken, alwaysNotTaken, btfnt, oneBit, twoBit, gshare, tournament | |
| Predictors (trace / compare) | checkboxes | same list | at least one |
| Table size | select | 8, 16, 32, 64 | hide for static predictors |
| Counter bits | select | 1, 2, 3 | only for counter-based |
| History bits | select | 1–8 | only for gshare, tournament |
| Initial state | select | 0 SNT, 1 WNT, 2 WT, 3 ST | label depends on counter bits |
| Forwarding | toggle | on / off | |
| Branch resolution | read-only label | EX | fixed in this version |

Each field has a one-line help text explaining its effect.

---

## 7. Pages (in sidebar order)

### 7.1 Dashboard
- Stat cards (from `pipelineResult.metrics`, or from `runResult` if only trace mode ran): Instructions, Branches, Accuracy %, Misprediction %, Total cycles, CPI, IPC, Stall cycles, Flushed instructions.
- "Where did the cycles go?" horizontal stacked bar: useful cycles vs stall cycles vs flush cycles.
- Summary card: sample name / program length, predictor, config.
- Empty state when nothing ran: "Write a program or pick a sample, then press Run."

### 7.2 Editor
Two tabs: **Source** and **Assembled**.
- **Source:** CodeMirror with line numbers and MIPS syntax highlighting (opcodes, registers `$t0`, labels `LOOP:`, immediates, comments `#`). Errors from `errors[]` → red underline on the line + message in a side list; click a message to jump to the line. Samples dropdown (from `GET /api/samples`).
- While running, show a small badge next to each line with the stage that instruction is in **now** (`IF / ID / EX / MEM / WB`, from `currentSnapshot.stages`).
- **Assembled:** table from `compileResult.instructions`: index, PC (hex), source line, real instruction (pseudo-instructions like `li` highlighted in accent color because they were expanded), rs, rt, rd, imm / target. Plus the symbol table (`symbols`).

### 7.3 Execution & Branch trace (trace mode)
- **Execution step-through:** code list with the current instruction highlighted (`runResult.execution.steps[currentStep]`), registers that changed glow, and a line "What happened": e.g. `bne $t0,$t1 → $t0=1, $t1=4 → not equal → Taken → recorded as branch #1`.
- **Branch trace table:** `#`, PC (hex), instruction, actual (T / NT badge).
- **Trace strip:** one row per distinct branch PC; columns = time order; each cell a T (orange) or NT (blue) square; empty cells where another branch happened. This shows the "shape" of the program.

### 7.4 Predictor
Works in both modes:
- **Trace mode (replay):** buttons to pick a predictor from `runResult.results`; Back / Next branch / To end / Reset over `perBranch[currentBranch]`.
- **Pipeline mode (live):** reads `currentSnapshot.predictorState` and `currentSnapshot.branchResolved`.

Content:
- Card: current branch (text), Predicted → Actual (T/NT badges), Result (Correct green / Mispredicted red).
- **Pattern history table:** grid of `table.length` cells, each showing index and state label, colored by state (Taken side orange, Not-taken side blue); the entry used now has an accent outline.
- **2-bit FSM drawing (SVG):** 4 states `SNT ⇄ WNT ⇄ WT ⇄ ST`; current state filled with accent; the previous state dashed outline; the transition arrow just taken animates once.
- **GHR** (gshare / tournament): bits as squares, newest on the right; show the index formula `index = (PC >> 2 XOR GHR) mod size` with the computed value.
- **Tournament:** local table, global table and selector table side by side; show which one was chosen.
- **Static predictors:** show the rule text instead of a table.
- History row: ✓ / ✗ for every branch so far. Small line chart of cumulative accuracy.

### 7.5 Pipeline (most important screen)
- Top: 5 boxes IF, ID, EX, MEM, WB with the instruction in each stage now (from `currentSnapshot.stages`). Empty stage (`null`) = "bubble". `valid: false` = red, struck through, label "flushed". Branch in IF/ID/EX shows its prediction badge.
- Main: **pipeline diagram** — rows = instructions in fetch order (use `index` + occurrence, the same instruction can appear many times in a loop), columns = cycles 1…current. Each cell shows the stage name. Build it from all snapshots up to `currentCycle`.
  - Stall cell: amber, label `stall`.
  - Flushed: red with strike-through.
  - Forwarded into EX: violet, small `⇢` icon (from `forwarding.A/B`).
  - Branch resolved: ✓ or ✗ on the EX cell (from `branchResolved`).
  - Current cycle column highlighted; auto-scroll to keep it visible.
- Hover a row → tooltip (prediction, actual, retired cycle) and set `highlightIndex` (the Editor line highlights too).
- Side panel "Why?": list `currentSnapshot.events`.
- Legend always visible.

### 7.6 Datapath
- Simplified SVG of the MIPS pipelined datapath: PC → Instruction memory → IF/ID → Register file → ID/EX → (Mux A, Mux B) → ALU → EX/MEM → Data memory → MEM/WB → write-back to Register file. Control unit on top.
- Above each pipeline register: the instruction text inside it now.
- Highlight the active paths of the current cycle (e.g. data memory path when `memoryAccess` is not null).
- Forwarding paths (EX/MEM → Mux, MEM/WB → Mux) drawn dashed violet, lit only when `forwarding.A` or `forwarding.B` uses them.
- Stall: "STALL" badge on PC and IF/ID. Flush: IF/ID and ID/EX greyed with a red "FLUSH" badge.
- "Why?" panel under the drawing (same events).

### 7.7 Control signals
- Table: rows = signals (`RegDst, RegWrite, ALUSrc, ALUOp, MemRead, MemWrite, MemToReg, Branch, Jump, ForwardA, ForwardB, Stall, Flush`), columns = stages ID, EX, MEM, WB with the instruction in each stage as the column header.
- Value 1 or a non-default value → accent background; 0 → muted; `X` (don't care) → grey.
- Click a signal name → side panel with its meaning and when it is 1.
- Data: `currentSnapshot.controlSignals` if present; ForwardA/B from `forwarding`, Stall from `stall`, Flush from `flush`. If `controlSignals` is missing (engine not ready), show the table with "—" and a note "Control signals not available yet" (do not invent values).

### 7.8 Compare
- Controls: sample / current program, predictor checkboxes, button **Compare**.
- Calls both `POST /api/run` (accuracy) and `POST /api/pipeline/compare` (cycles).
- Charts (Recharts, sorted best first): Accuracy %, CPI, Total cycles, Stall vs Flush cycles (stacked).
- **Miss heatmap:** rows = predictors, columns = branches 1…N (from `runResult.results[].perBranch`), top row = actual T/NT, cells green ✓ / red ✗. This is the clearest visual of where each predictor fails.
- Cumulative accuracy line chart (one line per predictor).
- Comparison table with all numbers; the winner row has a badge.
- One auto-generated sentence, e.g. "GShare needed 8 fewer cycles than 2-bit on this program."

### 7.9 History
- After every successful run, save to `localStorage`: id, date, program source, mode, config, metrics (never the snapshots — too big).
- Table: date, program (first line or sample name), predictor(s), accuracy, CPI, cycles; buttons **Load** (re-run with same source + config), **Delete**.
- Select two rows → **Compare selected** (side-by-side metrics).
- **Export JSON** / **Import JSON** buttons.

---

## 8. Visual design

- Clean dark theme, professional typography, structured panels; monospace font for code, addresses and numbers.
- Fixed semantic colors (define once in `tailwind.config.js`, use everywhere):

| Meaning | Color |
|---|---|
| Correct prediction | green |
| Mispredict / flush / error | red |
| Stall | amber |
| Forwarding | violet (dashed lines in SVG) |
| Taken | orange |
| Not taken | blue |
| Changed value | short cyan glow |
| Current cycle / selection | accent blue outline |

- Every page that uses colors shows a small legend.
- Animations are short (≤ 300 ms) and only reflect state changes in the data.
- Desktop first (≥ 1280 px). Must stay usable at 1024 px.

---

## 9. API contracts (build against these exactly)

All numbers in JSON are numbers (display addresses in hex: `0x00400014`). Registers inside instructions are **numbers 0–31**; in snapshots they are named (`"$t0"`).

### Errors (any endpoint)
```json
{ "ok": false, "error": { "code": "COMPILE_ERROR", "message": "…", "details": [ { "line": 3, "message": "Unknown register $t12" } ] } }
```
Codes: `EMPTY_SOURCE, COMPILE_ERROR, UNKNOWN_PREDICTOR, INVALID_CONFIG, STEP_LIMIT, CYCLE_LIMIT, RUNTIME_ERROR, PIPELINE_MISMATCH, INTERNAL_ERROR`. Show `message` in a toast; for `COMPILE_ERROR` and `RUNTIME_ERROR` also mark `details[].line` in the editor.

### `GET /api/samples`
```json
[ { "id": "nested-loop", "name": "Nested loop", "description": "…", "source": "…" } ]
```
Samples: Simple loop, Conditional branches, Nested loops, Alternating pattern, Data hazard, Load-use hazard, Branch misprediction.

### `POST /api/compile` — `{ "source": "…" }`
```json
{
  "ok": true,
  "instructions": [
    { "index": 5, "pc": 4194324, "line": 6, "source": "bne $t0, $t1, INNER", "text": "bne $t0, $t1, INNER",
      "op": "BNE", "rs": 8, "rt": 9, "rd": null, "imm": null, "targetAddress": 4194320, "fromPseudo": false }
  ],
  "symbols": { "OUTER": 4194312, "INNER": 4194320 },
  "data": [ { "address": 268500992, "value": 10, "label": "array" } ],
  "stats": { "instructions": 8, "labels": 2 }
}
```

### `POST /api/run` (trace mode) — `{ "source", "predictors": [...], "config": {...} }`
```json
{
  "ok": true,
  "program": { "instructions": [ … ] },
  "execution": {
    "instructionsExecuted": 26,
    "steps": [
      { "i": 0, "index": 0, "pc": 4194304, "text": "addi $t2, $zero, 0",
        "changedRegister": "$t2", "value": 0, "branch": null,
        "registers": { "$zero": 0, "$t0": 0, "…": 0 } },
      { "i": 5, "index": 5, "pc": 4194324, "text": "bne $t0, $t1, INNER",
        "changedRegister": null, "value": null,
        "branch": { "n": 1, "taken": true, "a": 1, "b": 4 },
        "registers": { "…": 0 } }
    ],
    "finalRegisters": { "$t0": 4, "$t1": 4, "$t2": 2, "$t3": 2 }
  },
  "trace": [
    { "n": 1, "pc": 4194324, "text": "bne $t0, $t1, INNER", "target": 4194320, "taken": true }
  ],
  "results": [
    {
      "predictor": "twoBit", "accuracy": 50, "correct": 5, "incorrect": 5,
      "perBranch": [
        { "n": 1, "pc": 4194324, "predicted": false, "actual": true, "correct": false, "index": 5,
          "stateBefore": { "type": "twoBit", "table": [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1] },
          "stateAfter":  { "type": "twoBit", "table": [1,1,1,1,1,2,1,1,1,1,1,1,1,1,1,1] } }
      ]
    }
  ],
  "ranking": ["alwaysTaken", "btfnt", "twoBit", "oneBit", "gshare"],
  "winner": "alwaysTaken"
}
```

### `POST /api/pipeline` — `{ "source", "predictor": "twoBit", "config": {...}, "maxCycles": 10000 }`
```json
{
  "ok": true,
  "program": { "instructions": [ … ] },
  "snapshots": [ Snapshot, … ],
  "metrics": {
    "totalCycles": 38, "retiredInstructions": 26, "fetched": 34, "flushedInstructions": 8,
    "stallCycles": 0, "CPI": 1.46, "IPC": 0.68,
    "branches": 10, "mispredictions": 5, "accuracy": 50, "mispredictionRate": 50
  },
  "final": { "registers": { … }, "memory": {}, "cycles": 38, "retired": 26,
             "fetched": 34, "flushed": 8, "stallCycles": 0, "branches": 10, "mispredictions": 5 },
  "check": { "matchesReference": true }
}
```

### Snapshot (one per cycle) — exact shape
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
  "registers": { "$zero": 0, "$at": 0, "…": 0, "$t0": 0, "$t1": 4, "$t2": 0, "$t3": 2, "…": 0, "$ra": 0 },
  "changedRegisters": ["$t1"],
  "memoryAccess": null,
  "predictorState": { "type": "twoBit", "table": [1,1,1,1,1,2,1,1,1,1,1,1,1,1,1,1] },
  "retired": 1,
  "events": [
    "addi $t1, $zero, 4 retired",
    "Forward $t0 from EX/MEM to ALU input A (bne $t0, $t1, INNER)",
    "Forward $t1 from MEM/WB to ALU input B (bne $t0, $t1, INNER)",
    "bne $t0, $t1, INNER resolved: Taken, predicted Not taken → MISPREDICT",
    "bne $t2, $t3, OUTER fetched → predict Not taken",
    "Flush 2 wrong-path instruction(s), redirect PC to 0x00400010"
  ]
}
```
Field rules:
- A stage is `null` when empty (bubble).
- `valid: false` = flushed in this cycle.
- `prediction` exists only on branches.
- `stall: true` = the instruction in ID waits; ID/EX gets a bubble next cycle.
- `forwarding.A` / `.B`: `"NONE" | "EX_MEM" | "MEM_WB"`.
- `memoryAccess`: `null` or `{ "type": "read" | "write", "address": number, "value": number }`.
- `retired`: 0 or 1.
- `controlSignals` (optional, may be added later): `{ "ID": {…}, "EX": {…}, "MEM": {…}, "WB": {…} }` → handle its absence.

`predictorState` shapes:
```json
{ "type": "alwaysTaken" }
{ "type": "oneBit", "table": [0,1,…] }
{ "type": "twoBit", "table": [0..3, …] }
{ "type": "gshare", "ghr": 6, "historyBits": 4, "table": [ … ] }
{ "type": "tournament", "ghr": 6, "localHistory": [ … ], "localTable": [ … ], "globalTable": [ … ], "selector": [ … ], "chosen": "global" }
```

### `POST /api/pipeline/compare` — `{ "source", "predictors": [...], "config": {...} }`
```json
{ "ok": true,
  "results": [ { "predictor": "twoBit", "metrics": { …same as /api/pipeline metrics… } } ],
  "winner": "tournament" }
```
(No snapshots here — too big.)

---

## 10. Mock mode (start today)

- One API client `src/api/client.js` with `compile`, `run`, `pipeline`, `comparePipeline`, `samples`.
- `VITE_USE_MOCK=true` → each function returns data from `src/mocks/*.json` after a 300 ms delay; `false` → real `fetch` to `VITE_API_URL`.
- Use the repository file **`mock/snapshots.json`** (real pipeline output format, 9 cycles of the nested-loop program with a 2-bit predictor, including a forwarding cycle and a misprediction + flush in cycle 8). Build `src/mocks/pipeline.json` from it (add `metrics`, `final`, `check`).
- Create the other mocks by hand following section 9, using the same nested-loop program:
  ```
          li   $t2, 0
          li   $t3, 2
  OUTER:  li   $t0, 0
          li   $t1, 4
  INNER:  addi $t0, $t0, 1
          bne  $t0, $t1, INNER
          addi $t2, $t2, 1
          bne  $t2, $t3, OUTER
  ```
  Its branch trace is: T T T NT T T T T NT NT (10 branches; branch 5 and 10 are the outer branch at PC 0x0040001C, the others the inner branch at 0x00400014). Final registers: `$t0=4, $t1=4, $t2=2, $t3=2`; 26 instructions executed.
- Add one **error mock** (`COMPILE_ERROR` on line 3) and a switch in the dev menu to trigger it, so error states are built too.

---

## 11. Suggested structure

```
client/src/
├── api/client.js
├── mocks/ compile.json run.json pipeline.json pipelineCompare.json samples.json error.json
├── store/simStore.js
├── components/ Panel, StatCard, Badge, StageCell, Legend, EmptyState, Toast, HexValue
├── layout/ AppShell, Sidebar, Toolbar, StatusBar, ConfigDrawer, RightPanel (Registers, Memory)
└── pages/ Dashboard, Editor, Execution, Predictor, Pipeline, Datapath, Signals, Compare, History
```

---

## 12. Acceptance checklist

- [ ] All 9 pages render with mock data and have empty states and error states.
- [ ] Compile marks error lines; Assembled tab shows instructions and symbols.
- [ ] Play / Pause / Back / Step cycle / Step instruction / Reset / Speed work on the snapshots with no server calls.
- [ ] Step instruction stops exactly on the next snapshot with `retired === 1`.
- [ ] Pipeline diagram shows stall (amber), flush (red, struck), forwarding (violet), branch ✓ / ✗, current cycle column.
- [ ] Cycle 8 of the mock shows the misprediction and the 2 flushed instructions correctly on Pipeline, Datapath and Predictor pages.
- [ ] Predictor page shows table, FSM, GHR (gshare) and replay over `perBranch`.
- [ ] Compare shows accuracy, CPI, cycles, stall/flush charts, miss heatmap and a winner.
- [ ] Changing any config resets results.
- [ ] History saves, loads, deletes, exports and imports.
- [ ] Hovering an instruction highlights it on Editor and Pipeline (linked views).
- [ ] No hardcoded metrics anywhere in components.
- [ ] Switching `VITE_USE_MOCK` to `false` needs no other code change.
