# Core_vision API

HTTP JSON API for the MIPS branch-prediction simulator. Base URL: `http://localhost:3001`
(override port with `PORT`; frontend typically reads `VITE_API_URL`).

- All responses are JSON. `Content-Type` for POST bodies must be `application/json`; body limit `1mb`.
- CORS is enabled for all origins.
- The server **never crashes**: `uncaughtException` / `unhandledRejection` are logged and swallowed,
  every handler is wrapped in `safe(...)`, a malformed JSON body returns `INVALID_JSON`,
  unknown routes return `NOT_FOUND`, and any other failure returns `INTERNAL_ERROR`.
- Error shape (all errors): `{ "ok": false, "error": { "code": "…", "message": "…", "details": [ … ] } }`
  (`details` only on `COMPILE_ERROR`; omitted otherwise).
- Note: handlers currently live in `src/server/handlers.js` on top of the **fakes** in `src/fakes/`
  (`assemble`, `execute`, `createPredictor`, `runOnTrace`, `SAMPLES`); the **real** pipeline is `src/pipeline/`.
- `predictor` names (`PREDICTOR_NAMES`): `alwaysTaken`, `alwaysNotTaken`, `btfnt`, `oneBit`, `twoBit`, `gshare`.
- Predictor `config`: validated keys `tableSize` (`8|16|32|64`), `historyBits` (integer `1..8`), `forwarding` (`boolean`);
  other keys are passed through to `createPredictor(name, config)` (e.g. `counterBits`, `initialState`).
- Pipeline `config.forwarding` default `true`; pipeline `config` also accepts `branchResolution` (`"EX"`, default).
- **Every request creates a NEW predictor instance** (`createPredictor` each time); no state is shared across requests.
- No database; no Step/Pause/Reset endpoints.

---

## `GET /api/health`

**Request body:** none.
**Success `200`:** `{ "ok": true }`.
**Error example** (`GET` with malformed JSON body + `Content-Type: application/json`; health itself has no error path):
```json
{ "ok": false, "error": { "code": "INVALID_JSON", "message": "Malformed JSON body: …" } }
```
```bash
curl http://localhost:3001/api/health
```

## `GET /api/samples`

**Request body:** none.
**Success `200`:** bare JSON **array** (no `ok` field!): `[{ id, name, description, source }]`.
`source` is the raw MIPS text to feed to `/api/compile`, `/api/run`, `/api/pipeline`, `/api/pipeline/compare`.
**Error example** (malformed JSON body on a GET + JSON content-type):
```json
{ "ok": false, "error": { "code": "INVALID_JSON", "message": "Malformed JSON body: …" } }
```
```bash
curl http://localhost:3001/api/samples
# trimmed:
[ { "id": "nested-loop", "name": "Nested loops",
    "description": "Inner loop runs 4 times inside an outer loop that runs 2 times.",
    "source": "li $t2, 0\nli $t3, 2\nOUTER: li $t0, 0\n…" } ]
```

## `POST /api/compile`

**Request body:** `{ "source": "<MIPS source>" }` — `source` required, non-empty string.
**Success `200`:**
```json
{ "ok": true,
  "instructions": [ { "index": 0, "pc": 4194304, "line": 1, "source": "li $t2, 0", "text": "addi $t2, $zero, 0",
                      "op": "ADDI", "rs": 0, "rt": 10, "rd": null, "imm": 0, "targetAddress": null, "fromPseudo": true } ],
  "symbols": { "OUTER": 4194312, "INNER": 4194320 },
  "data": [],
  "stats": { "instructions": 8, "labels": 2 } }
```
`instructions[i]`: `index`, `pc` (`.text` base `0x00400000` + 4·i), `line`, `text`, `op`
(`ADD ADDI SUB AND OR XOR NOR ANDI ORI LUI LW SW BEQ BNE J JAL JR NOP`; `fakeExecEngine` also accepts `ADDU/SUBU`),
`rs/rt/rd` (register numbers 0–31 or null), `imm`, `targetAddress`, plus `source`/`fromPseudo`.
`data[i]`: `{ address, value, … }` (`.data` base `0x10010000`). `stats.instructions` = instruction count; `stats.labels` = symbol count.
**Error example:** `{ "ok": false, "error": { "code": "COMPILE_ERROR", "message": "The program has errors.", "details": [ { "line": 3, "message": "Unknown register $t12" } ] } }`
```bash
curl -X POST http://localhost:3001/api/compile \
  -H 'Content-Type: application/json' \
  -d "$(curl -s http://localhost:3001/api/samples | node -e \
      'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.stringify({source:JSON.parse(d)[0].source})))')"
```

## `POST /api/run`

**Request body:** `{ "source": "…", "predictors": ["alwaysTaken","twoBit","alwaysNotTaken"], "config": {…}, "maxSteps": 10000 }`
- `source` required; `predictors` required, non-empty array of known names; `config` optional; `maxSteps` optional number (default `10000`; `STEP_LIMIT` past it).
**Success `200`:**
```json
{ "ok": true,
  "program": { "instructions": [ …same instruction objects as /api/compile… ] },
  "execution": { "instructionsExecuted": 26, "steps": [ … ], "finalRegisters": { "$zero": 0, "$t0": 4, "…": 0 } },
  "trace": [ { "n": 1, "pc": 4194324, "text": "bne $t0, $t1, INNER", "target": 4194320, "taken": true } ],
  "results": [ { "predictor": "alwaysTaken", "accuracy": 70, "correct": 7, "incorrect": 3,
                 "perBranch": [ { "n": 1, "pc": 4194324, "predicted": true, "actual": true, "correct": true,
                                  "index": null, "stateBefore": {}, "stateAfter": {} } ] } ],
  "ranking": [ "alwaysTaken", "twoBit", "alwaysNotTaken" ],
  "winner": "alwaysTaken" }
```
`trace` = branch-only trace (`BEQ/BNE`, `n`,`pc`,`text`,`target`,`taken`); `accuracy` = %; `ranking` sorted by accuracy desc; `winner` = `ranking[0]`.
`execution.steps[i]`: `{ i, index, pc, text, changedRegister, value, branch, registers }`. `finalRegisters`/`registers`: 32 keys `$zero…$ra`.
**Error example:** `{ "ok": false, "error": { "code": "UNKNOWN_PREDICTOR", "message": "Unknown predictor: magic" } }`
```bash
curl -X POST http://localhost:3001/api/run -H 'Content-Type: application/json' \
  -d '{"source":"<source from /api/samples>","predictors":["alwaysTaken","twoBit","alwaysNotTaken"]}'
```

## `POST /api/pipeline`

**Request body:** `{ "source": "…", "predictor": "twoBit", "config": { "forwarding": true }, "maxCycles": 10000 }`
- `source` required; `predictor` optional (default `"twoBit"`, must be known); `config` optional; `maxCycles` optional number (default `10000`; `CYCLE_LIMIT` past it).
**Success `200`:**
```json
{ "ok": true,
  "program": { "instructions": [ … ] },
  "snapshots": [ { "cycle": 1, "pc": 4194308,
                   "stages": { "IF": {"index":0,"text":"addi $t2, $zero, 0","valid":true}, "ID": null, "EX": null, "MEM": null, "WB": null },
                   "stall": false, "flush": null, "forwarding": { "A": "NONE", "B": "NONE" }, "branchResolved": null,
                   "registers": { "$zero": 0, "…": 0 }, "changedRegisters": [], "memoryAccess": null,
                   "predictorState": { "type": "twoBit", "table": [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1] },
                   "retired": 0, "events": [] } ],
  "metrics": { "totalCycles": 38, "retiredInstructions": 26, "fetched": 34, "flushedInstructions": 8, "stallCycles": 0,
               "CPI": 1.46, "IPC": 0.68, "branches": 10, "mispredictions": 5, "accuracy": 50, "mispredictionRate": 50 },
  "final": { "registers": {…}, "memory": { "0x10010000": 0 }, "cycles": 38, "retired": 26, "fetched": 34,
             "flushed": 8, "stallCycles": 0, "branches": 10, "mispredictions": 5 },
  "check": { "matchesReference": true } }
```
- `snapshots`: one per cycle; `stages.IF/ID/EX/MEM/WB` = `{index,text,valid,prediction?}` or `null`;
  `forwarding` `A/B` ∈ `NONE|EX_MEM|MEM_WB`; `branchResolved` `{pc,predicted,actual,correct}` or null; `flush` `{flushedIndexes}` or null; `memoryAccess` `{type,address,value}` or null. Example above shows **cycle 1** trimmed.
- `metrics` (from `computeMetrics`): `totalCycles retiredInstructions fetched flushedInstructions stallCycles CPI IPC branches mispredictions accuracy mispredictionRate`.
- `final`: `registers memory cycles retired fetched flushed stallCycles branches mispredictions`. `memory` keys hex `"0x…"`.
- `check.matchesReference`: pipeline final registers vs plain `execute(program)`; `false` → `PIPELINE_MISMATCH` `500`.
**Error example:** `{ "ok": false, "error": { "code": "PIPELINE_MISMATCH", "message": "Pipeline result differs from the reference execution." } }`
```bash
curl -X POST http://localhost:3001/api/pipeline -H 'Content-Type: application/json' \
  -d '{"source":"<source from /api/samples>","predictor":"twoBit","config":{"forwarding":true}}'
```

## `POST /api/pipeline/compare`

**Request body:** `{ "source": "…", "predictors": ["alwaysTaken","alwaysNotTaken","twoBit"], "config": {…}, "maxCycles": 10000 }`
- same fields as `/api/pipeline` minus `predictor`; `predictors` required, non-empty array of known names.
**Success `200`:** **metrics only, no snapshots**; `winner` = predictor with the lowest `metrics.totalCycles`.
```json
{ "ok": true,
  "results": [ { "predictor": "alwaysTaken",
                 "metrics": { "totalCycles": 34, "retiredInstructions": 26, "fetched": 32, "flushedInstructions": 6,
                              "stallCycles": 0, "CPI": 1.31, "IPC": 0.76, "branches": 10, "mispredictions": 3,
                              "accuracy": 70, "mispredictionRate": 30 } } ],
  "winner": "alwaysTaken" }
```
**Error example:** `{ "ok": false, "error": { "code": "CYCLE_LIMIT", "message": "CYCLE_LIMIT: stopped after 10000 cycles" } }`
```bash
curl -X POST http://localhost:3001/api/pipeline/compare -H 'Content-Type: application/json' \
  -d '{"source":"<source from /api/samples>","predictors":["alwaysTaken","alwaysNotTaken","twoBit"]}'
```

---

## Error codes (all errors share `{ ok:false, error:{ code, message, details? } }`)

| code | HTTP | when (from code) |
|---|---|---|
| `EMPTY_SOURCE` | 400 | `source` missing, not a string, or blank |
| `COMPILE_ERROR` | 400 | `assemble` returned `errors`; `details: [{ line, message }]` |
| `UNKNOWN_PREDICTOR` | 400 | unknown predictor name; `predictors` not an array / empty ("Pick at least one predictor."); `predictor` unknown |
| `INVALID_CONFIG` | 400 | `tableSize` not `8/16/32/64`; `historyBits` not integer `1..8`; `forwarding` not boolean |
| `STEP_LIMIT` | 400 | `/api/run`: exceeded `maxSteps` (default 10000), message starts `STEP_LIMIT` |
| `CYCLE_LIMIT` | 400 | `/api/pipeline`, `/api/pipeline/compare`: exceeded `maxCycles` (default 10000), message starts `CYCLE_LIMIT` |
| `RUNTIME_ERROR` | 400 | message starts `RUNTIME_ERROR`, e.g. unaligned `lw`/`sw` address |
| `PIPELINE_MISMATCH` | 500 | `/api/pipeline`: pipeline result differs from reference execution |
| `INVALID_JSON` | 400 | malformed JSON request body (also applies to GETs with a JSON body); message starts `Malformed JSON body:` |
| `NOT_FOUND` | 404 | unknown route, `Cannot <METHOD> <path>` |
| `INTERNAL_ERROR` | 500 | any other exception; message starts with… anything not matching the codes above |

Success responses are never `{ ok:false, … }`. `GET /api/samples` returns a bare array (no `ok`); `GET /api/health` returns `{ ok:true }`.

## Currently fake vs real (see `docs/backend-guide.md`)

- **Real:** `src/pipeline/*` (`createPipeline`, `computeMetrics`, forwarding, hazards); `src/server/*`; every test.
- **Fake (temporary, swappable at one import line in `handlers.js`):** `src/fakes/fakeParser.js`, `fakeExecEngine.js`, `fakePredictors.js`, `samples.js`, `_stubs.js`.
  Currently `POST /api/compile` falls back to the first sample for unrecognized source (`fakeParser`), `SAMPLES` has 3 programs, and a source containing `ERROR` yields a synthetic `COMPILE_ERROR`. JSON shapes above are stable regardless.

---

## How to run

```bash
npm install            # express + cors (no other dependencies; Node 18+)
npm test               # node --test  → all 72 tests must pass
npm start              # node src/server/app.js  → http://localhost:3001  (PORT env overrides; fallback 3001)
npm run smoke          # smoke test: server must ALREADY be running; API_URL env overrides base URL
```

`npm run smoke` (`scripts/smoke.js`) checks `GET /api/samples`, `POST /api/compile`, `POST /api/run`, `POST /api/pipeline`,
`POST /api/pipeline/compare` plus this contract: Nested loops → 8 instructions / 26 executed / 10 branches /
accuracy 70·50·30; pipeline `twoBit` forwarding on → 38 snapshots, CPI 1.46, `matchesReference`; Load-use → 10 vs 17 cycles;
prints `✓`/`✗` per assertion; **exits 1 if anything failed**. No new dependencies. (`npm run demo` runs the pipeline CLI.)
