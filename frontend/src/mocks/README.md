# Mock API data

With `VITE_USE_MOCK=true` (the default in `.env.development`), `src/api/mock.js` answers every API call from these files after a 300 ms delay. Set it to `false` to call the real backend at `VITE_API_URL`; no other code changes.

All files follow the contracts in the frontend spec (§9) and `docs/pipeline-contracts.md` on the `pipeline/step6-snapshot-contract` branch.

| File | Endpoint | Content |
|---|---|---|
| `samples.json` | `GET /api/samples` | The 7 sample programs |
| `compile.json` | `POST /api/compile` | Nested-loop program |
| `run.json` | `POST /api/run` | Nested loop, all 7 predictors replayed on the trace `T T T NT T T T T NT NT` |
| `pipeline.json` | `POST /api/pipeline` | Nested loop, 2-bit predictor, 38 cycles |
| `pipelineCompare.json` | `POST /api/pipeline/compare` | Nested loop, all 7 predictors |
| `error.json` | any (dev menu → *Force compile error*) | `COMPILE_ERROR` on line 3 |
| `scenarios/<sample-id>/…` | same endpoints | The same files for the other samples, plus `pipeline.<predictor>.json` for every predictor (lazy-loaded) |
| `meta.json` | — | Config the mocks were generated with (the UI warns when your config differs) |

## Where the data comes from

- **Cycles 1–9 of `pipeline.json` are copied verbatim** from the pipeline team's real output (`mock/snapshots.json`, saved as `scripts/fixtures/snapshots.json`). Only the register file was widened to all 32 registers.
- Everything else is produced by `scripts/generate-mocks.mjs`. This small reference model is used for development only. It re-simulates the program and **fails if its cycles 1–9 differ from the fixture**. Its nested-loop / 2-bit metrics match the spec example: 38 cycles, 26 retired, 34 fetched, 8 flushed, CPI 1.46, IPC 0.68, 50 % accuracy.
- Regenerate after a contract change: `node scripts/generate-mocks.mjs`.

## Mock scenario selection

The mock picks the scenario whose sample source matches the editor text (comments and spacing are ignored). Any other program gets the nested-loop data, and the UI says so with a toast. The mocks were generated with the default config (16 entries, 2-bit counters, 4 history bits, initial state 1, forwarding on). Changing the config in mock mode does not change the numbers, and the UI warns about that too.

## `controlSignals` (assumed shape, not yet produced by the engine)

The canonical `pipeline.json` has **no** `controlSignals`, like the real engine today. The Signals page then shows its "not available yet" state. The scenario files include them so the populated table can be built. The assumed shape is:

```json
"controlSignals": {
  "ID":  { "RegDst": 1, "RegWrite": 1, "ALUSrc": 0, "ALUOp": "10", "MemRead": 0, "MemWrite": 0, "MemToReg": 0, "Branch": 0, "Jump": 0 },
  "EX":  { … }, "MEM": { … }, "WB": null
}
```

Values are `0 | 1 | "X"` (don't care); `ALUOp` is `"00" | "01" | "10" | "11" | "XX"`. A stage is `null` when it is empty or flushed. If the engine team picks a different shape, change the Signals page reader and regenerate.
