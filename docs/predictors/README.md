# MIPS32 Branch Engine

The branch prediction engine of this project: a TypeScript branch-direction prediction library for the in-order MIPS32 pipeline in `src/pipeline`. It offers a minimal fetch/execute integration API, 41 selectable predictor models, optional research-input events, resolved-trace comparison and synthetic regression workloads.

The source lives in `src/predictors/engine/` and is compiled to `dist/predictors/` by `npm run build:predictors` (also run automatically before `npm test`, `npm start` and `npm run demo`). The simulator does not use the engine directly: `src/predictors/index.js` is the adapter that exposes the 7 predictors used by the server and the UI (`alwaysTaken`, `alwaysNotTaken`, `btfnt`, `oneBit`, `twoBit`, `gshare`, `tournament`) on top of the engine's predictor IDs.

## Features

- **Live pipeline integration:** call `predict()` at fetch and `update()` at execute.
- **Automatic branch ancestry:** the library creates private dynamic IDs, tracks nested branches and squashes younger descendants after a misprediction.
- **Consistent class-based API:** `PipelineBranchPredictor` for live prediction and `CompareBranchPredictors` for comparing algorithms.
- **41 predictor IDs:** static, counter/history, hybrid, neural, TAGE and research-oriented models.
- **Rich optional input events:** decoded instructions, operands, memory accesses, unconditional control flow, call/return context, fetch blocks and pipeline events where supported.
- **Detailed result contracts:** exported types for tickets, live reports, comparison results, per-PC statistics, MPKI and logical storage estimates.
- **Reproducible regression data:** 18 deterministic synthetic workloads with 147,456 branch records in total.

## Requirements

- Node.js 20 or later
- npm

## Quick start

From the project root:

```bash
npm install
npm run build:predictors
npm test
```

The examples below import the compiled engine from the project root (`./dist/predictors/index.js`).

### Live MIPS32 pipeline

```ts
import { PipelineBranchPredictor } from './dist/predictors/index.js';

const predictor = new PipelineBranchPredictor('gshare');

// Fetch: provide the decoded branch address, opcode and destination.
const ticket = predictor.predict({
  pc: 0x0040_1000,
  opcode: 'BEQ',
  targetAddress: 0x0040_1080,
});
const nextFetchAddress = ticket.predictedNextAddress;

// Execute: provide the resolved outcome from your simulator.
const actualTaken = true; // Replace with the condition resolved by the CPU.
predictor.update(ticket, actualTaken);

// Optional: pass retired instruction count to calculate MPKI.
const report = predictor.getStats(120);
console.log({ nextFetchAddress, accuracy: report.stats.accuracy, mpki: report.mpki });
```

### Compare predictors on a resolved trace

```ts
import { CompareBranchPredictors } from './dist/predictors/index.js';

const comparison = new CompareBranchPredictors([
  'always-not-taken',
  'bimodal-2bit',
  { id: 'gshare', config: { tableSize: 512, historyBits: 9 } },
  'tage',
], { warmupBranches: 1, measuredInstructionCount: 80 });

const results = comparison.compare([
  { pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100, actualTaken: false },
  { pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100, actualTaken: true },
  { pc: 0x1004, opcode: 'BNE', targetAddress: 0x0ff0, actualTaken: true },
]);

for (const result of results) {
  console.log(result.predictorId, result.stats.accuracy, result.stats.mispredictions, result.mpki);
}
```

The comparison object selects its predictor IDs in the constructor. Use `.setPredictors([...])` to replace the selection later without creating another object. `.compare(trace, options?)` runs clean, independent instances of the currently selected predictors for that trace; predictor training from an earlier comparison is not reused.

## Public API

The engine entry point (`src/predictors/engine/index.ts`, compiled to `dist/predictors/index.js`) exposes exactly two runtime classes:

| Class | Purpose |
|---|---|
| `PipelineBranchPredictor` | Connects one predictor to one live in-order MIPS32 pipeline. Methods: `predict()`, `update()`, `getStats()`, `reset()` and advanced `feedInput()`. |
| `CompareBranchPredictors` | Selects predictor IDs in its constructor, lets you replace them through `.setPredictors(selections)`, and compares them through `.compare(trace, options?)`. |

The entry point also exports TypeScript types such as `BranchInput`, `PredictionTicket`, `PipelinePredictionReport`, `PredictorStatsSnapshot`, `PredictorSelection`, `ResolvedBranchInput`, `BenchmarkOptions`, `ComparisonResult` and `PredictorStorageEstimate`.

`PipelineBranchPredictor` derives the MIPS32 fall-through address (`PC + 4`), generates private dynamic branch identity, and tracks nested speculative ancestry from branch addresses. The caller does not pass child lists, dynamic IDs, resolution cycles or recovery lists. For an in-order pipeline, call `update()` in fetch order. Younger tickets invalidated by an older misprediction must not be updated.

## Available predictors

| Family | IDs |
|---|---|
| Static | `always-taken`, `always-not-taken`, `btfnt`, `opcode-heuristic`, `static-loop`, `cfg-probability`, `compiler-hint`, `profile-guided` |
| Dynamic counters/history/hybrids | `one-bit-bht`, `bimodal-2bit`, `n-bit-counter`, `gag`, `gap`, `pag`, `pap`, `gshare`, `gselect`, `tournament`, `agree`, `bi-mode`, `yags`, `skewed`, `path-based`, `loop` |
| Neural / weighted history | `perceptron`, `mpp`, `local-perceptron`, `hashed-perceptron`, `piecewise-linear`, `gehl`, `o-gehl` |
| TAGE and research models | `tage`, `l-tage`, `tage-sc`, `tage-sc-l`, `morsl`, `runlts`, `mpp-tage`, `rabt`, `offset-free-tage-sc`, `ahead-pipelined-tage` |

The exact algorithm idea, paper/PDF links, implementation status, known limitations and research-fidelity labels are documented in [algorithms.md](algorithms.md). Do not treat an **educational / unverified** model as a bit-exact reproduction or as evidence for published accuracy, MPKI, timing, energy or hardware area.

## Documentation

- [Algorithm overview and research references](algorithms.md)
- [Complete integration and API guide](usage.md)

The usage guide describes every public class method, constructor input, result field, statistics field, MPKI calculation, storage-estimate field, optional metadata field, input event family, lifecycle state and bundled example.

## Examples

Build first, then run from the project root:

```bash
node examples/predictors/pipeline-session.mjs
node examples/predictors/nested-branches.mjs
node examples/predictors/pipeline-recovery.mjs
node examples/predictors/compare-trace.mjs
```

## Synthetic benchmark workloads

`data/predictors/manifest.json` lists 18 deterministic workloads, each with 8,192 branches (147,456 branch records total). The datasets include fixed-direction branches, alternating behavior, loop exits, nested loops, local/global/long history, path correlation, aliasing, phase changes, fetch-block contexts, call/return, register-dependent and memory-stride patterns.

Run a workload against selected predictors:

```bash
npm run benchmark:synthetic -- --trace alternating --predictors always-not-taken,bimodal-2bit,gshare --warmup 256 --limit 4096
```

`--trace` accepts a manifest workload name or a `.jsonl` file path. `--predictors` accepts a comma-separated list of IDs. `--instructions <count>` enables MPKI calculation for the measured window. See `npm run benchmark:synthetic -- --help` for all options.

## Development and verification

```bash
npm run typecheck
npm test
npm run benchmark:synthetic -- --trace alternating --predictors always-not-taken,bimodal-2bit,gshare
```

`npm test` builds the TypeScript project and runs API, lifecycle, algorithm-behavior, documentation and predictor-catalog tests.

## Academic project information

Developed as an academic project associated with the Faculty of Engineering, Zagazig University, Computer and Systems Engineering Department. This academic affiliation is descriptive only and does not imply official university endorsement, ownership or sponsorship.

## License

This project is distributed under the MIT License. See [LICENSE](LICENSE).
