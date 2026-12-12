# Core Vision: MIPS Branch Prediction Simulator

An educational simulator of a MIPS processor with a 5-stage pipeline. Write a MIPS program in the browser, watch it run cycle by cycle (stalls, forwarding, flushes, control signals) and compare 7 branch prediction algorithms on the same program.

## Screenshots

**Dashboard:** headline metrics for the nested loop with the 2-bit predictor.

![Dashboard](docs/screenshots/dashboard.png)

**Pipeline:** cycle-by-cycle view with a misprediction flush.

![Pipeline](docs/screenshots/pipeline.png)

**Compare:** the 7 predictors on the same program.

![Compare](docs/screenshots/compare.png)

## Features

- **Assembler** for a MIPS subset with labels, `.data` / `.text` sections and pseudo-instructions, with line-numbered error messages.
- **Reference simulator** that runs the program one instruction at a time and records the branch trace.
- **5-stage pipeline** (IF, ID, EX, MEM, WB) with forwarding, load-use stalls, branch prediction in IF, branch resolution in EX and flushes. Every cycle is returned as a snapshot, and the pipeline result is checked against the reference simulator.
- **7 branch predictors**, run on the branch trace (accuracy) or inside the pipeline (cycles and CPI).
- **Web UI** with 9 pages: Dashboard, Editor, Execution, Predictor, Pipeline, Datapath, Signals, Compare and History.
- **HTTP API** used by the UI, documented in [`docs/API.md`](docs/API.md).

## Branch predictors

| Name | Idea | Settings |
|---|---|---|
| `alwaysTaken` | Every branch is predicted taken. | none |
| `alwaysNotTaken` | Every branch is predicted not taken. | none |
| `btfnt` | Backward taken, forward not taken: a branch to a lower address (a loop) is predicted taken. | none |
| `oneBit` | A table of 1-bit entries indexed by `(PC >> 2) mod tableSize` remembers the last outcome. | `tableSize` |
| `twoBit` | A table of 2-bit saturating counters indexed by `(PC >> 2) mod tableSize`: two wrong guesses in a row flip the prediction. | `tableSize`, `initialState` |
| `gshare` | Counters indexed by `(PC >> 2) XOR global history`, so the same branch can learn different patterns. | `tableSize`, `historyBits`, `counterBits`, `initialState` |
| `tournament` | A local predictor (per-branch history) and a global predictor (global history) compete; a chooser table learns which one to trust. | `tableSize`, `historyBits`, `counterBits` |

Defaults: `tableSize` 16, `historyBits` 4, `counterBits` 2, `initialState` 1. The server accepts `tableSize` 8, 16, 32 or 64 and `historyBits` 1 to 8.

The predictors are built on a larger TypeScript branch prediction engine with 41 models, described in [`docs/predictors/README.md`](docs/predictors/README.md).

Results on the `nested-loop` sample (10 branches, forwarding on):

| Predictor | Accuracy | Cycles | CPI |
|---|---|---|---|
| alwaysTaken | 70% | 34 | 1.31 |
| alwaysNotTaken | 30% | 44 | 1.69 |
| btfnt | 70% | 34 | 1.31 |
| oneBit | 40% | 40 | 1.54 |
| twoBit | 50% | 38 | 1.46 |
| gshare | 20% | 44 | 1.69 |
| tournament | 30% | 42 | 1.62 |

## Pipeline model

- Five stages: IF, ID, EX, MEM, WB, one instruction per stage.
- Branches (`beq`, `bne`) are predicted in IF and resolved in EX. A misprediction flushes the 2 younger instructions (2-cycle penalty).
- `j` and `jal` are resolved in IF with no penalty. `jr` is resolved in EX; when its target is not the next instruction it flushes like a mispredicted branch.
- Forwarding from EX/MEM and MEM/WB into EX. EX/MEM has priority, and `$zero` is never forwarded.
- A load followed by an instruction that uses the loaded register costs 1 stall cycle, then the value is forwarded from MEM/WB.
- With forwarding off, an instruction waits in ID until the register it needs has been written.
- The register file is written in the first half of a cycle and read in the second half.
- `.text` starts at `0x00400000` and `.data` at `0x10010000`.

The full contract between the modules is in [`docs/pipeline-contracts.md`](docs/pipeline-contracts.md).

## Supported instructions

| Kind | Instructions |
|---|---|
| R-type | `add`, `addu`, `sub`, `subu`, `and`, `or`, `xor`, `nor` |
| I-type | `addi`, `andi`, `ori`, `lui` |
| Memory | `lw`, `sw` |
| Branches | `beq`, `bne` |
| Jumps | `j`, `jal`, `jr` |
| Other | `nop` |
| Pseudo-instructions | `li`, `la`, `move`, `nop` |
| Directives | `.data`, `.text`, `.word`, `.space`, `.globl` |

## Sample programs

| ID | Name | What it shows |
|---|---|---|
| `nested-loop` | Nested loops | Inner loop runs 4 times inside an outer loop that runs 2 times. |
| `simple-loop` | Simple loop | One backward branch that is taken 4 times, then falls through. |
| `load-use` | Load-use hazard | `lw` followed by an instruction that needs the loaded value. |
| `conditional-branches` | Conditional branches | Two if statements: the first `beq` is taken, the second is not. |
| `alternating` | Alternating branch | A branch inside a loop that is taken, then not taken, again and again. |
| `data-hazard` | Data hazards | Each instruction needs the result of the one before it. |
| `branch-misprediction` | Branch misprediction | A short inner loop that keeps changing direction, so predictors miss often. |

## Getting started

Requirements: Node.js 20 or later and npm.

```bash
npm install
npm start
```

`npm start` builds the predictors and starts the API on `http://localhost:3001` (set `PORT` to change it).

In a second terminal, start the web UI:

```bash
cd frontend
npm install
npm run dev
```

Vite prints the local URL to open (by default `http://localhost:5173`). The UI calls the API at `http://localhost:3001`; to use another address, set `VITE_API_URL` in `frontend/.env.local` (see `frontend/.env.example`).

## Scripts

Run from the project root:

| Command | What it does |
|---|---|
| `npm test` | Builds the predictors and runs every test with `node --test`. |
| `npm start` | Builds the predictors and starts the API server. |
| `npm run demo` | Prints the pipeline diagram and a predictor comparison in the terminal. Options: `--program nested\|loaduse`, `--predictor alwaysTaken\|alwaysNotTaken\|twoBit`, `--forwarding on\|off`. |
| `npm run api-check` | Checks a running server against the samples (pass another base URL after `--`). |
| `npm run benchmark:synthetic` | Runs engine predictors on the synthetic traces in `data/predictors/` (see `npm run benchmark:synthetic -- --help`). |
| `npm run build:predictors` | Compiles the TypeScript engine to `dist/predictors/`. |
| `npm run typecheck` | Type-checks the engine without emitting files. |

Run from `frontend/`: `npm run dev`, `npm run build`, `npm run preview`, `npm run lint`.

## Project structure

```
src/
├── parser/       assembler: assemble(source) → { instructions, data, symbols, errors }
├── exec/         register file, memory, ALU, executeInstruction and the reference simulator
├── control/      control unit: getControlSignals(instruction)
├── pipeline/     5-stage pipeline, forwarding, hazard detection and metrics
├── trace/        branch trace building, validation and replay
├── predictors/   adapter for the 7 predictors, and engine/ with the TypeScript engine
├── samples/      the 7 sample programs
└── server/       Express API (app.js) and request handlers (handlers.js)
frontend/         React + Vite web UI
tests/            node:test suites for every module
docs/             API, contracts and module guides
scripts/          demo, API check and synthetic benchmark
examples/         examples of the predictor engine API
data/predictors/  synthetic branch traces for the benchmark
mock/             pipeline snapshot fixture used by the tests
```

## API

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/health` | `{ ok: true }` |
| `GET` | `/api/samples` | the 7 sample programs |
| `POST` | `/api/compile` | assembled instructions, symbols, data and stats |
| `POST` | `/api/run` | reference execution, branch trace and the accuracy of each chosen predictor |
| `POST` | `/api/pipeline` | one snapshot per cycle, metrics and the final state for one predictor |
| `POST` | `/api/pipeline/compare` | pipeline metrics for several predictors and the winner |

Errors have the shape `{ ok: false, error: { code, message, details? } }`. Full request and response models: [`docs/API.md`](docs/API.md) and [`docs/api-flow.md`](docs/api-flow.md).

## Team

| Name | GitHub | Part |
|---|---|---|
| Ahmed Elkholy | [AhmedElkholy10](https://github.com/AhmedElkholy10) | 5-stage pipeline, hazards and forwarding, integration |
| Habiba | [habiba-furany](https://github.com/habiba-furany) | Assembler (parser), control unit, sample programs |
| Norhan Yasser | [norhan-yasser](https://github.com/norhan-yasser) | Execution engine and reference simulator |
| Farah Hamza | [farahhamza-gif](https://github.com/farahhamza-gif) | Branch trace |
| Elsayed | [ENGxELSAYED](https://github.com/ENGxELSAYED) | Branch prediction engine |
| Ahmed Waleed | [dravdzo](https://github.com/dravdzo) | Backend API server |
| Muhamed Safwat | [Muhamedsafwat](https://github.com/Muhamedsafwat) | Frontend |

## License

[MIT](LICENSE) © 2026 Core Vision Team.
