# Pipeline usage guide (for the Backend)

Everything you need is exported from one file:

```js
import { createPipeline, computeMetrics } from "../src/pipeline/index.js";
```

## 1. Run a program on the pipeline

```js
const pipeline = createPipeline({
  program,      // output of the Parser: { instructions: [...], data: [...] }
  predictor,    // a NEW predictor instance (one per run)
  config: { forwarding: true }   // false = stalls instead of forwarding
});

const result = pipeline.run(10000);   // maxCycles
// result = { snapshots: Snapshot[], final: Final }
```

- `program.instructions` must follow `docs/pipeline-contracts.md` (registers as numbers 0..31).
- `program.data` is optional: `[{ address, value }]` for the `.data` segment.
- `predictor` needs `predict(pc, target)`, `update(pc, taken)`, `getState()`. Pass `null` to always predict Not taken.
- Always create a **new** predictor for every run, so runs never share state.

## 2. Compute the metrics

```js
const metrics = computeMetrics(result);
```

```json
{
  "totalCycles": 38, "retiredInstructions": 26, "fetched": 34, "flushedInstructions": 8,
  "stallCycles": 0, "CPI": 1.46, "IPC": 0.68,
  "branches": 10, "mispredictions": 5, "accuracy": 50, "mispredictionRate": 50
}
```

All values are counted from the snapshots (cycle by cycle), not estimated with a formula.
These are the same field names the Frontend expects (`docs/frontend-prompt.md`, section 9).

## 3. Suggested `/api/pipeline` handler

```js
app.post("/api/pipeline", (req, res) => {
  const { source, predictor: name, config = {}, maxCycles = 10000 } = req.body;

  const program = assemble(source);
  if (program.errors?.length) {
    return res.status(400).json({ ok: false, error: { code: "COMPILE_ERROR", message: "Compile error", details: program.errors } });
  }

  try {
    const result = createPipeline({ program, predictor: createPredictor(name, config), config }).run(maxCycles);
    const metrics = computeMetrics(result);
    const reference = execute(program);
    const matchesReference = sameRegisters(result.final.registers, reference.finalRegisters);
    if (!matchesReference) {
      return res.status(500).json({ ok: false, error: { code: "PIPELINE_MISMATCH", message: "Pipeline result differs from reference" } });
    }
    res.json({ ok: true, program, snapshots: result.snapshots, metrics, final: result.final, check: { matchesReference } });
  } catch (e) {
    const code = e.message.split(":")[0];
    const known = ["CYCLE_LIMIT", "RUNTIME_ERROR"];
    res.status(known.includes(code) ? 400 : 500).json({ ok: false, error: { code: known.includes(code) ? code : "INTERNAL_ERROR", message: e.message } });
  }
});
```

## 4. Suggested `/api/pipeline/compare` handler

Same as above, in a loop over `predictors`, returning **metrics only** (no snapshots):

```js
const results = predictors.map((name) => {
  const r = createPipeline({ program, predictor: createPredictor(name, config), config }).run(maxCycles);
  return { predictor: name, metrics: computeMetrics(r) };
});
const winner = results.reduce((a, b) => (b.metrics.totalCycles < a.metrics.totalCycles ? b : a)).predictor;
res.json({ ok: true, results, winner });
```

## 5. Errors thrown by the pipeline

| Message starts with | Meaning | HTTP |
|---|---|---|
| `CYCLE_LIMIT` | program did not finish within `maxCycles` (infinite loop?) | 400 |
| `RUNTIME_ERROR` | e.g. unaligned `lw` / `sw` address | 400 |
| anything else | bug | 500 |

## 6. Try it without a server

```bash
npm run demo
npm run demo -- --predictor alwaysTaken
npm run demo -- --program loaduse --forwarding off
```

## 7. Temporary parts

`src/pipeline/_stubs.js` (RegisterFile, Memory, executeInstruction, simple predictors) is temporary.
It will be replaced by the Exec Engine and Prediction modules; the pipeline API above will not change.
