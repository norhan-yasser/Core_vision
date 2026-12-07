# Using the Branch Engine

This guide describes the package's public integration surface, the values returned by it, the supported lifecycle, and the examples. The library is designed for a MIPS32 in-order pipeline simulator.

## 1. Install and build

Requirements:

- Node.js 20 or newer.
- npm.
- TypeScript is installed as the project's development dependency.

From the project root:

```bash
npm install
npm run build:predictors
npm test
```

`npm run build:predictors` creates `dist/predictors/`. `npm test` builds first and then runs the Node.js test suite. Do not edit `dist/` manually; it is generated from `src/predictors/engine/`.

The engine is now part of the simulator project, not a separate package. There is nothing to install on its own: build it with `npm run build:predictors` (`npm test` and `npm start` run this step automatically), then import it from `dist/predictors/index.js`. The simulator itself uses it through `src/predictors/index.js`.

## 2. Public API at a glance

There are exactly **two public runtime entry points**:

| Export | Purpose |
|---|---|
| `PipelineBranchPredictor` | Connects one predictor to one running in-order pipeline. Call `predict()` at fetch and `update()` at execute. It owns dynamic branch IDs, ancestry, ordering and wrong-path squash handling. |
| `CompareBranchPredictors` | A comparison class. Select predictor IDs in its constructor, then call `.compare(trace, options?)` to replay the same resolved trace through independent predictor instances. This is a sequential trace benchmark, not a speculative cycle-accurate pipeline. |

The package also exports TypeScript types for inputs, options and results. Types do not add runtime functions to the public API.

## 3. Live pipeline integration

### The smallest working example

```ts
import { PipelineBranchPredictor } from '@mips-simulator/branch-engine';

const branchPredictor = new PipelineBranchPredictor('gshare');

// FETCH: send the branch's decoded identity and target.
const ticket = branchPredictor.predict({
  pc: 0x0040_1000,
  opcode: 'BEQ',
  targetAddress: 0x0040_1080,
});

// The fetch stage selects the address from the prediction.
const nextFetchAddress = ticket.predictedNextAddress;

// ... later, when this branch reaches EXECUTE ...
const actualTaken = true; // Replace with the condition resolved by the CPU.
branchPredictor.update(ticket, actualTaken);

console.log(branchPredictor.getStats());
```

The host sends the branch's **PC, decoded opcode and target address**. It does not create a dynamic ID, calculate a resolution cycle, maintain a child list, identify nested branches or call a separate recovery function. The library derives the sequential MIPS32 address as `PC + 4`, assigns its own private dynamic ID, and uses the returned ticket to match the execute-stage outcome to the fetch-stage prediction.

### `new PipelineBranchPredictor(predictorId, options?)`

- `predictorId`: one of the 41 IDs listed in [the algorithm guide](./algorithms.md). For example `gshare`, `tage`, `mpp-tage` or `opcode-heuristic`.
- `options.config`: optional predictor-specific configuration. Omitted fields use that algorithm's defaults. Configuration field names and bounds belong to the predictor metadata; invalid values are rejected by the factory/config validator.
- `options.availableInputs`: optional list of signal capabilities the host can provide. It defaults to the standard branch-only inputs. A predictor that declares an additional required signal is rejected during construction if the capability is missing.

Examples:

```ts
const defaultGShare = new PipelineBranchPredictor('gshare');

const tunedGShare = new PipelineBranchPredictor('gshare', {
  config: { tableSize: 1024, historyBits: 10 },
});

const twoBitBimodal = new PipelineBranchPredictor('bimodal-2bit', {
  config: { tableSize: 512, counterBits: 2, initialState: 3 },
});
```

### `predict(input)` — fetch stage

`input` is a `BranchInput`:

| Field | Required? | Meaning |
|---|---:|---|
| `pc` | yes | Unsigned 32-bit address of the branch instruction. |
| `opcode` | yes | Decoded opcode string, such as `BEQ`, `BNE`, `BGTZ`, `BLEZ`, `BLTZ` or `BGEZ`. The predictor may support a narrower opcode subset. |
| `targetAddress` | yes | Unsigned 32-bit destination address if Taken. |
| `sourceRegisterIndices` | no | Decoded source-register numbers (0–31), in instruction operand order. These are register identities, not run-time values. |
| `staticMetadata` | no | Optional compiler/CFG/profile/loop metadata described below. |

The instance also exposes a read-only `predictorId` getter, which returns the canonical ID selected by the constructor.

The method returns an immutable `PredictionTicket`:

| Property | Meaning |
|---|---|
| `predictorId` | Canonical ID of the selected algorithm. |
| `pc` | PC of the predicted branch. |
| `predictedTaken` | Direction selected by the predictor. |
| `predictedNextAddress` | `targetAddress` when Taken, otherwise the MIPS32 fall-through address (`PC + 4`, with unsigned 32-bit wraparound). Use this address for the next fetch. |
| `confidence` | Optional predictor confidence value. Its scale/interpretation is predictor-specific; do not assume it is a calibrated probability. |
| `debugInfo` | Optional diagnostic details. Shape and meaning are predictor-specific and should not be used as a control contract. |

Keep the ticket and pass the **same ticket object** to `update()`. Do not construct one yourself, copy it, serialize it and reconstruct it, or use a ticket from another predictor instance.

### `update(ticket, actualTaken)` — execute stage

```ts
branchPredictor.update(ticket, actualTaken);
```

`actualTaken` must be a boolean representing the resolved branch condition. The method trains the predictor and records the result. When the actual direction differs from the prediction, the engine automatically invalidates younger in-flight descendants tracked under that speculative path.

**Call `update()` in fetch order.** This project models an in-order MIPS pipeline, so an older branch reaches execute before any younger branch. The check is explicit: trying to update a younger outstanding ticket first throws an error. This protects predictor training from a younger wrong-path branch that should have been squashed by an older branch.

### How nested branches are handled internally

The integration code does not need an `if parent/child` path:

1. At each fetch, pass the branch's ordinary `pc`, `opcode` and `targetAddress` to `predict()`.
2. The engine records the address selected by that prediction and links the new branch to the closest pending branch whose predicted path contains its PC. It uses aligned 4-byte MIPS address progression and a conservative latest-pending fallback because ordinary non-branch fetches are not part of the minimal API.
3. At execute, call `update(ticket, actualTaken)`.
4. If the parent is mispredicted, the engine walks its descendant tree and invalidates all younger in-flight descendants. A ticket for a squashed branch is stale and cannot subsequently be updated.
5. If a parent is correct, its descendants remain pending and can be updated normally.

This automatic ancestry tracking is designed for the in-order MIPS pipeline and the minimal conditional-branch fetch stream. It is not a general out-of-order execution or full control-flow recovery simulator. The address fallback cannot infer every possible path when there are unreported indirect jumps, delay-slot semantics, variable-width instructions, address-space changes or other control transfers. If the simulator has richer control-flow information, use the optional event channel where the selected predictor supports it.

### Normal branch states and errors

| Situation | What happens |
|---|---|
| `predict()` succeeds | A new ticket becomes outstanding. The caller uses `predictedNextAddress`. |
| `update(ticket, correctOutcome)` | The prediction is trained/recorded and the ticket is consumed. Descendants remain active. |
| `update(ticket, wrongOutcome)` | The misprediction is recorded, the ticket is consumed, and speculative descendants are automatically squashed. |
| Update a younger ticket before an older one | Throws an in-order fetch-order error. No update is performed. |
| Update the same ticket twice | Throws an unknown/already-updated ticket error. |
| Update a squashed ticket | Throws an unknown/squashed ticket error. |
| Pass a ticket from another instance or a copied object | Rejected; tickets are opaque instance-owned handles. |
| Pass malformed addresses, opcode, register indices or metadata | Rejected with a type/range error. |
| `reset()` while tickets are pending | Clears predictor state/statistics and invalidates every outstanding ticket. |

### `getStats(totalRetiredInstructions?)`

Returns a `PipelinePredictionReport`. For example:

```ts
const report = branchPredictor.getStats(120);

console.log(report.predictorId);
console.log(report.stats.accuracy);
console.log(report.stats.perPc?.['0x00001000']);
console.log(report.pendingPredictions);
console.log(report.mpki);
```

The report fields are:

| Field | Meaning |
|---|---|
| `predictorId` | Canonical ID of the predictor connected to this session. |
| `stats` | Immutable `PredictorStatsSnapshot` for this live session. Detailed fields are listed below. |
| `pendingPredictions` | Number of prediction tickets that have been issued but not yet updated or squashed. |
| `mpki` | Optional mispredictions per thousand retired instructions. Present only when `totalRetiredInstructions` is supplied. |

The `stats` object contains:

| Stats field | Meaning |
|---|---|
| `predictionsIssued` | All prediction calls issued in this session, including those later discarded as wrong-path predictions. |
| `resolvedPredictions` | Predictions that reached `update()` and received an actual outcome. |
| `correctPredictions` | Resolved predictions whose direction matched the actual outcome. |
| `mispredictions` | Resolved predictions whose direction differed from the actual outcome. |
| `squashedPredictions` | Younger in-flight predictions discarded after an older branch misprediction. They are not counted as resolved. |
| `accuracy` | `correctPredictions / resolvedPredictions × 100`, as a percentage from 0 to 100. It is 0 when there are no resolved predictions. |
| `mispredictionRate` | `mispredictions / resolvedPredictions × 100`, as a percentage from 0 to 100. It is 0 when there are no resolved predictions. |
| `perPc` | Map keyed by static branch PC in zero-padded hexadecimal form. Each entry has `resolved`, `correct` and `mispredictions` counts for that PC. |

For example, `report.stats.perPc['0x00001000']` might contain `{ resolved: 12, correct: 10, mispredictions: 2 }`. These are aggregated dynamic occurrences of the same static PC; they do not identify individual dynamic branches.

When `totalRetiredInstructions` is provided, MPKI is calculated as:

```text
MPKI = (stats.mispredictions / totalRetiredInstructions) × 1000
```

It must be a positive safe integer and cannot be less than the resolved branch count. Its count must refer to the same measured execution interval as the prediction statistics.

### `reset()`

Resets the predictor's learned state and all counters, clears pending branches, and makes all existing tickets invalid. The internal ticket sequence remains monotonic so an old ticket can never become valid by reusing a sequence number.

## 4. Optional metadata on a branch

The minimal branch interface is enough for ordinary branch prediction. Static and frontend metadata are optional enrichment, not mandatory boilerplate.

```ts
const ticket = branchPredictor.predict({
  pc: 0x1000,
  opcode: 'BNE',
  targetAddress: 0x0ff0,
  sourceRegisterIndices: [8, 9],
  staticMetadata: {
    cfgTakenProbability: 0.73,
    profileTakenProbability: 0.81,
    compilerHint: 'taken',
    loop: {
      isLoopBackEdge: true,
      likelyTaken: true,
      expectedIterations: 12,
    },
    branchClass: 'loop',
    programContextId: 'parser-function-7',
  },
});
```

Fields:

| Metadata | Meaning / consumer |
|---|---|
| `cfgTakenProbability` | Probability from an upstream control-flow-graph analysis; used by `cfg-probability`. Must be in [0, 1]. |
| `profileTakenProbability` | Previously measured Taken frequency; used by `profile-guided`. Must be in [0, 1]. |
| `compilerHint` | Explicit `taken` or `not-taken` compiler/frontend direction hint; used by `compiler-hint`. |
| `loop.likelyTaken` | Explicit loop direction hint; highest priority in `static-loop`. |
| `loop.isLoopBackEdge` | Explicit loop back-edge classification; second priority in `static-loop`. |
| `loop.expectedIterations` | Estimated iteration count; used by `static-loop` when the earlier loop fields are absent. |
| `branchClass` | Optional `loop`, `if`, `call` or `unknown` classification for richer algorithms/frontends. |
| `programContextId` | Optional application/function/context key for predictors that consume program context. |
| `sourceRegisterIndices` | Register identities (0–31), not register values. Use the event stream if a research predictor needs run-time values. |

Only supply metadata your frontend actually knows. Incorrect probabilities or hints can make a metadata-driven predictor worse.

## 5. Optional ordered input stream: `feedInput(event)`

Most integrations should use only `predict()` and `update()`. `feedInput()` is an advanced side channel for research predictors that use information unavailable in `BranchInput`, such as unconditional jumps, decoded non-branch instructions, register values, memory accesses, call/return context, fetch blocks or pipeline events.

The host must declare every feature it can provide when constructing the predictor. For example, to let a GAg instance incorporate unconditional-branch history:

```ts
import { PipelineBranchPredictor } from '@mips-simulator/branch-engine';

const predictor = new PipelineBranchPredictor('gag', {
  availableInputs: [
    'branch-pc',
    'branch-opcode',
    'branch-target',
    'branch-outcome',
    'unconditional-branch-outcome',
  ],
});

predictor.feedInput({
  kind: 'unconditional-branch',
  sequence: 1,
  pc: 0x1004,
  opcode: 'J',
  targetAddress: 0x1800,
  committedPath: true,
});

const ticket = predictor.predict({ pc: 0x1800, opcode: 'BEQ', targetAddress: 0x1810 });
predictor.update(ticket, true);
```

The `sequence` field on every input event is a host-owned, non-negative integer and must be strictly increasing across the entire `feedInput()` stream for that predictor instance. It is not a branch dynamic ID. Send events in dynamic program order. Mark wrong-path events with `committedPath: false` where that field is supported.

Supported event families (the exact required fields are enforced by TypeScript and runtime validation):

| `kind` | What it can describe |
|---|---|
| `instruction` | Decoded non-branch/branch instruction details, source operand values, destination values and in-flight operation counts. |
| `memory-access` | Load/store address, size, optional value/register and associated branch. |
| `unconditional-branch` | Direct/indirect jump or call target and committed-path status. |
| `branch-prediction-context` | An external TAGE direction and confidence class for a predictor that consumes TAGE context. |
| `mpp-training-context` | MPP/combiner prediction, filtering and speculative/resolution training decisions. |
| `control-flow` | Call, return or indirect-jump context, optionally including function/address-space/context IDs and call depth. |
| `fetch-block` | A fetch block's instruction sequence and ordered conditional branches for block/rank-oriented research predictors. |
| `pipeline` | Stage/cycle and dynamic instruction/branch identity, including squash events. |
| `prefetch` | Prefetch issue/complete/cancel/insert/evict lifecycle information. |

### Event field reference

Every top-level event carries a `sequence` number. It must be a non-negative safe integer and strictly increase across all calls to `feedInput()` on the same predictor instance. Events must be sent in dynamic program order. Fields marked optional can be omitted; fields not marked optional are required by the TypeScript contract.

**`instruction`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind` | yes | Literal `instruction`. |
| `sequence` | yes | Event order number. |
| `pc`, `opcode` | yes | Unsigned 32-bit instruction address and decoded mnemonic. |
| `operationClass` | no | `branch`, `integer`, `load`, `store`, `call`, `return` or `other`. |
| `sourceOperands` | no | Array of `{ register, value }` pairs captured after register read/rename. A value may be a finite number, `bigint` or boolean. |
| `destinationRegister` | no | Destination architectural register identifier (number or string). |
| `destinationValue` | no | Result value (finite number, `bigint` or boolean). |
| `committedPath` | no | Whether the instruction belongs to the architecturally correct path. |
| `associatedBranchId` | no | Dynamic branch identity whose prediction window contains this instruction. |
| `inFlightInstances` | no | Non-negative count of younger in-flight instances of this arithmetic operation. |

**`memory-access`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind`, `sequence`, `pc` | yes | Literal kind, event order and memory instruction address. |
| `operation` | yes | `load` or `store`. |
| `effectiveAddress` | yes | Effective memory address as a non-negative number or `bigint`. |
| `accessSizeBytes` | yes | One of 1, 2, 4, 8 or 16 bytes. |
| `value` | no | Accessed value (finite number, `bigint` or boolean). |
| `destinationRegister` | no | Destination register when relevant, such as a load destination. |
| `signExtended` | no | Whether the loaded value was sign-extended. |
| `committedPath` | no | Whether this memory operation belongs to the correct path. |
| `associatedBranchId` | no | Dynamic branch whose prediction depends on the access, when known. |

**`unconditional-branch`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind`, `sequence` | yes | Literal kind and event order. |
| `pc`, `opcode`, `targetAddress` | yes | Transfer instruction address, decoded opcode and destination address. |
| `transferKind` | no | `direct-jump`, `indirect-jump`, `direct-call`, `indirect-call` or `return`. |
| `committedPath` | no | False marks a wrong-path transfer that must not enter committed history. |

**`branch-prediction-context`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind`, `sequence` | yes | Literal kind and event order. |
| `dynamicId` | yes | Host-provided dynamic branch identity for the associated context. |
| `tagePrediction` | yes | TAGE's Taken/Not-Taken result. |
| `tageConfidence` | yes | `none`, `low`, `medium` or `high`. |

**`mpp-training-context`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind`, `sequence` | yes | Literal kind and event order. |
| `dynamicId` | yes | Dynamic branch identity associated with the MPP decision. |
| `overallPrediction` | yes | Final combined direction used by MPP speculative weight training. |
| `filtered` | no | Bloom-filter decision captured at speculative update time. |
| `speculativeUpdateEnabled` | no | Global speculative table-update gate at speculative update time. |
| `resolutionTrainingAllowed` | no | Resolution-time decision after outer Bloom-filter updates. |
| `resolutionSpeculativeUpdateEnabled` | no | Speculative table-update gate after resolution-time confidence throttling. |

**`control-flow`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind`, `sequence` | yes | Literal kind and event order. |
| `operation` | yes | `call`, `return` or `indirect-jump`. |
| `pc`, `targetAddress` | yes | Transfer address and destination address. |
| `transferKind` | no | More specific direct/indirect call, jump or return classification. |
| `returnAddress` | no | Return address where known. |
| `functionId` | no | Function identity. |
| `addressSpaceId` | no | Address-space/process identity. |
| `contextId` | no | Additional call/context identity. |
| `callDepth` | no | Non-negative call-stack depth. |
| `committedPath` | no | Whether the transfer belongs to the correct path. |

**`fetch-block`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind`, `blockId`, `sequence` | yes | Literal kind, non-empty block identity and event order. |
| `startPc`, `endPc` | yes | Inclusive block address range; end must not be below start. |
| `fetchCycle`, `predictionCycle`, `resolutionCycle` | no | Cycle timestamps for the block lifecycle. |
| `previousBlockLastBranchPc` | no | Final branch PC of the previous block, if supplied by the frontend. |
| `instructions` | yes | Ordered instruction events. Their own sequence values must strictly increase within the array. |
| `conditionalBranches` | yes | Conditional branches in occurrence order; each entry requires `dynamicId`, `pc`, `opcode` and `targetAddress`. Dynamic IDs must be unique within the block. |
| `committedPath` | no | Whether this block belongs to the architecturally correct path. |

**`pipeline`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind`, `sequence` | yes | Literal kind and event order. |
| `cycle` | yes | Non-negative pipeline cycle. |
| `stage` | yes | `fetch`, `decode`, `rename`, `execute`, `resolve`, `commit` or `squash`. |
| `dynamicInstructionId` | yes | Non-empty dynamic instruction identity. |
| `associatedBranchId` | no | Dynamic branch associated with this pipeline event. |
| `committedPath` | no | Whether the instruction/event belongs to the correct path. |

**`prefetch`**

| Field | Required? | Meaning |
|---|---:|---|
| `kind`, `sequence` | yes | Literal kind and event order. |
| `cycle` | yes | Non-negative cycle at which the prefetch event occurred. |
| `action` | yes | `issue`, `complete`, `cancel`, `insert` or `evict`. |
| `contextId` | yes | Context identity as a non-empty string or number. |
| `patternSet` | no | Non-negative pattern-set index. |
| `transferredEntries` | no | Non-negative number of transferred entries. |
| `success` | no | Optional success indicator. |

### Capability names accepted by `availableInputs`

These strings declare which information the host can provide. They do not fabricate values; actual event data still has to be sent where a predictor consumes it.

| Capability | Information declared |
|---|---|
| `branch-pc`, `branch-opcode`, `branch-target`, `branch-outcome` | Basic conditional-branch identity and resolved direction. |
| `unconditional-branch-outcome` | Direct/indirect jumps, calls and returns in the control-flow history. |
| `tage-context` | External TAGE direction and confidence class. |
| `mpp-training-context` | MPP combination/filter/training decisions. |
| `instruction-stream` | Decoded instruction events and fetch-block instruction contents. |
| `register-values` | Source/destination values captured from architectural registers. |
| `memory-accesses` | Load/store effective addresses and access attributes. |
| `call-stack` | Call, return and indirect-control-flow context. |
| `fetch-blocks` | Fetch block and in-block branch ordering. |
| `branch-rank` | Branch rank within a fetch block, where supported by a research predictor. |
| `in-flight-window` | Number of in-flight arithmetic instances. |
| `previous-block-identity` | Identity of the preceding fetch block. |
| `global-history`, `local-history`, `path-history` | History signals used by history-based predictors. |
| `speculative-recovery` | Wrong-path squash and recovery information. |
| `cycle-timing` | Pipeline/prefetch cycle and stage timing. |
| `prefetch-events` | Prefetch issue/completion/cancel/insert/evict information. |
| `compiler-hints` | Compiler-provided branch-direction hints. |
| `profile-data` | External branch outcome-frequency/profile values. |

The `availableInputs` option is a capability declaration, not a request for the library to invent unavailable hardware state. A required feature missing from the declared profile rejects predictor construction. Some block-/pipeline-oriented research designs are only educational approximations through the scalar `predict()` path; a caller should not assume that `feedInput()` turns the two-method integration facade into a full cycle-accurate fetch-block or hardware timing simulator. Consult [the algorithm guide](./algorithms.md) and that predictor's metadata limitations before relying on research fidelity.

## 6. Comparing predictors on a trace: `CompareBranchPredictors`

Use this class when you already have resolved branch outcomes and want to compare selected predictors against the exact same trace. Select predictor names in the constructor, then provide a trace for each comparison. You can replace the selection later with `setPredictors()` without creating another comparison object.

### Smallest comparison example

```ts
import { CompareBranchPredictors } from '@mips-simulator/branch-engine';

const comparison = new CompareBranchPredictors([
  'always-not-taken',
  'bimodal-2bit',
  'gshare',
  'tage',
]);

const trace = [
  { pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100, actualTaken: false },
  { pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100, actualTaken: true },
  { pc: 0x1004, opcode: 'BNE', targetAddress: 0x0ff0, actualTaken: true },
];

const results = comparison.compare(trace);
for (const result of results) {
  console.log({
    predictor: result.predictorId,
    accuracyPercent: result.stats.accuracy,
    mispredictions: result.stats.mispredictions,
  });
}
```

The comparison class does not use a live speculative pipeline. Each candidate replays the same resolved rows sequentially and maintains its own predictor state.

### `new CompareBranchPredictors(selections, options?)`

`selections` is a non-empty array. You can provide plain IDs, which is the recommended form when default settings are enough:

```ts
const comparison = new CompareBranchPredictors(['bimodal-2bit', 'gshare', 'tage']);
```

Or pass `PredictorSelection` objects when one candidate needs a custom configuration:

```ts
const comparison = new CompareBranchPredictors([
  'bimodal-2bit',
  { id: 'gshare', config: { tableSize: 512, historyBits: 9 } },
  { id: 'tage', config: { tableSize: 2048 } },
]);
```

Each object has:

| Field | Required? | Meaning |
|---|---:|---|
| `id` | yes | Predictor ID from [the algorithm catalog](./algorithms.md). |
| `config` | no | Predictor-specific configuration object. Fields not supplied use that predictor's defaults. |

A predictor ID may appear only once in a comparison object. To compare two settings of the same algorithm in one run, use different predictor IDs only when the catalog defines them as separate entries; duplicate IDs are rejected. Constructor options are default benchmark settings and are overridden by options passed to `.compare()`.

### `.setPredictors(selections)`

Use this method when the user changes the algorithms selected in your application. It replaces the candidate list on the **same** `CompareBranchPredictors` object:

```ts
const comparison = new CompareBranchPredictors(['gshare', 'tage']);

const firstResults = comparison.compare(trace);

// The same object now compares a different group.
comparison.setPredictors(['bimodal-2bit', 'mpp']);
const secondResults = comparison.compare(trace);

console.log(comparison.predictorIds); // ['bimodal-2bit', 'mpp']
```

`selections` uses exactly the same format as the constructor: a non-empty array of predictor ID strings and/or `PredictorSelection` objects. Custom configurations are supported:

```ts
comparison.setPredictors([
  'bimodal-2bit',
  { id: 'gshare', config: { tableSize: 512, historyBits: 9 } },
]);
```

Behavior and validation:

- Each call creates new predictor instances for the new selection. Their learned state starts clean; the previous candidates and their state are no longer used by future `.compare()` calls.
- The method does not change constructor-level `BenchmarkOptions`. Those defaults remain active, and options passed to an individual `.compare()` still override them.
- `predictorIds` immediately reports the newly selected IDs in their supplied order.
- An empty selection, duplicate ID, unknown ID or invalid predictor configuration is rejected.
- The replacement is atomic. If validation or construction fails, the old selection remains active and can still be used for comparisons.
- Results returned by earlier calls are independent result snapshots; changing the selection does not rewrite those results.

You do not need to construct another `CompareBranchPredictors` object just because the user checks or unchecks algorithms in the UI. Call `setPredictors()` with the complete new selection, then call `.compare()` with the trace to evaluate that selection.

The class exposes a read-only `predictorIds` property. It returns the selected IDs in the current selection order (constructor order until the first call to `setPredictors()`):

```ts
console.log(comparison.predictorIds); // ['bimodal-2bit', 'gshare', 'tage']
```

### `.compare(trace, options?)`

`trace` is an array of `ResolvedBranchInput` records. Each item describes one dynamic occurrence of a conditional branch:

| Field | Required? | Meaning |
|---|---:|---|
| `pc` | yes | Unsigned 32-bit address of the branch instruction. |
| `opcode` | yes | Decoded branch opcode, such as `BEQ` or `BNE`. |
| `targetAddress` | yes | Destination address when the branch is Taken. |
| `actualTaken` | yes | Actual resolved branch direction from the execution trace. |
| `sourceRegisterIndices` | no | Decoded source-register identities (0–31). These are register numbers, not operand values. |
| `staticMetadata` | no | Optional CFG/compiler/profile/loop metadata described in section 4. |
| `resolutionCycle` | no | Optional non-negative, non-decreasing cycle number. When omitted, the library assigns monotonically increasing cycle values. |
| `inputEvents` | no | Optional ordered rich input events that precede this branch row. The event `sequence` values must increase across the trace. |

The library calculates `PC + 4` and creates private dynamic IDs. The caller does not provide a branch dynamic ID. Every predictor gets an independent instance and is reset before the trace is replayed. Reusing the same `CompareBranchPredictors` object for a second `.compare()` call resets its independently owned predictor instances first, so learned state from the previous call is not carried over.

### Comparison options (`BenchmarkOptions`)

Options can be passed to the constructor as defaults or to `.compare()` for one run. A per-call value overrides the matching constructor default.

| Option | Meaning and behavior |
|---|---|
| `warmupBranches` | Number of initial trace rows used to train predictor state but excluded from measured statistics. Default: `0`. |
| `measuredBranches` | Number of rows measured after warm-up. Default: all remaining rows. Must not exceed the trace remainder. |
| `measuredInstructionCount` | Retired-instruction count corresponding to the measured region. Enables MPKI. It must be a positive safe integer and at least as large as `measuredBranches`. |
| `storageConfigByPredictor` | Optional object mapping predictor ID to the configuration used by the logical storage estimator. |
| `storageConfigByCandidate` | Optional array of storage-estimator configurations aligned with the selection order. An entry here takes precedence over the ID-keyed map. |
| `includePerPc` | Include per-static-PC counters in each result's `stats`. Default: `true`; when `false`, `stats.perPc` is omitted. |
| `availableInputs` | Explicit list of predictor input features available to the trace source. If omitted, the comparator infers branch-only features plus features represented by the supplied `inputEvents`. |

The storage estimator configuration is separate from a candidate's predictor configuration: it describes the logical bit-count model and may use different assumptions from the algorithm runtime configuration.

### What `.compare()` returns: `ComparisonResult[]`

The result is a read-only array containing one `ComparisonResult` for each selected candidate. The order matches the constructor selection order.

| `ComparisonResult` field | Type / presence | Meaning |
|---|---|---|
| `predictorId` | `string` | Canonical ID of the algorithm that was run. |
| `candidateIndex` | `number` | Zero-based position in the constructor's candidate list. Use it to associate each result with the corresponding selection. |
| `stats` | `PredictorStatsSnapshot` | Prediction totals and accuracy for the measured window only. Warm-up rows train the predictor but do not contribute to these counters. |
| `warmupBranches` | `number` | Number of rows consumed as warm-up. |
| `measuredBranches` | `number` | Number of rows included in the measurement window. |
| `measuredInstructionCount` | `number`, optional | The retired-instruction count supplied for this measured window. Present only when provided. |
| `mpki` | `number`, optional | Mispredictions per thousand instructions. Present only when `measuredInstructionCount` is supplied. |
| `storage` | `PredictorStorageEstimate`, optional | Logical storage estimate when the estimator supports the selected ID/configuration. |
| `storageError` | `string`, optional | Error explanation when storage estimation fails. A storage-estimator error does not invalidate the branch-accuracy result. |

### Fields inside `result.stats`: `PredictorStatsSnapshot`

Both `ComparisonResult.stats` and `PipelinePredictionReport.stats` use the same statistics contract. The comparison path reports only the measured trace window. The live pipeline path reports everything accumulated by that live predictor instance.

| Stats field | Meaning |
|---|---|
| `predictionsIssued` | Number of predictions issued in the statistics window. In a live pipeline this includes predictions that may later be squashed. In a trace comparison it equals the measured branch count because the trace is replayed as resolved sequential events. |
| `resolvedPredictions` | Number of issued predictions that received an actual outcome and were resolved. |
| `correctPredictions` | Resolved predictions where predicted direction matched `actualTaken`. |
| `mispredictions` | Resolved predictions where predicted direction did not match `actualTaken`. This is the numerator used by MPKI. |
| `squashedPredictions` | Number of younger speculative predictions discarded after recovery. The trace-comparison API reports `0`, because it does not simulate wrong-path speculation. |
| `accuracy` | Percentage: `correctPredictions / resolvedPredictions × 100`. It is `0` when no predictions have been resolved. |
| `mispredictionRate` | Percentage: `mispredictions / resolvedPredictions × 100`. It is `0` when no predictions have been resolved. |
| `perPc` | Optional map keyed by zero-padded 8-digit hexadecimal static branch PC, for example `0x00001000`. Each value contains `resolved`, `correct` and `mispredictions` for that static address. |

`perPc` answers “how did this static branch address behave?” It aggregates all dynamic occurrences at that PC. It does not identify individual dynamic instances. In a comparison result, it is omitted when `includePerPc: false`.

### `PredictorStorageEstimate` inside `result.storage`

When present, `storage` contains:

| Storage field | Meaning |
|---|---|
| `predictorId` | Predictor ID for which the estimate was calculated. |
| `estimatedBits` | Estimated logical hardware-style state in bits. |
| `estimatedBytes` | Same estimate converted to bytes. |
| `exact` | Always `false` in this estimator. The number is an estimate, not a synthesized hardware measurement. |
| `publishedBaselineBits` | Optional published/reference bit count for the canonical profile, when the underlying source reports one. |
| `publishedBaselineBytes` | Optional byte conversion of the published/reference baseline. |
| `assumptions` | Array of strings describing what was counted, simplified or excluded. Read these before comparing storage values. |

The estimate excludes JavaScript object headers and runtime allocator overhead. It is not RTL synthesis area, silicon area, power, access latency or clock frequency. `storageError` is separate from `storage`: when the estimator cannot handle a predictor/configuration, the comparison result still contains prediction statistics and records the reason in `storageError`.

### MPKI: how to interpret it

MPKI is defined as:

```text
MPKI = (mispredictions / retired instructions) × 1000
```

For comparisons, supply `measuredInstructionCount` for the same measurement interval as `measuredBranches`. For the live pipeline, pass the total retired-instruction count to `getStats(totalRetiredInstructions)`. Do not use the full program instruction count with a trace truncated to a different measurement window; both counts must refer to the same region.

### Accuracy comparison versus live pipeline behavior

`CompareBranchPredictors` replays a resolved branch-direction trace. It does not model multiple outstanding wrong-path predictions, pipeline stage timing, recovery penalties, fetch bandwidth or speculative instruction execution. Consequently, its `squashedPredictions` is zero and its MPKI contains only the misprediction count from the supplied trace. Use `PipelineBranchPredictor` for the in-order fetch/execute integration and nested-branch squash behavior.

## 7. Examples and bundled data

After `npm run build:predictors`, run:

```bash
node examples/predictors/pipeline-session.mjs
node examples/predictors/nested-branches.mjs
node examples/predictors/pipeline-recovery.mjs
node examples/predictors/compare-trace.mjs
```

- `pipeline-session.mjs`: basic fetch prediction and execute update.
- `nested-branches.mjs`: a correct parent followed by a mispredicted child; the engine cancels the child's younger descendants.
- `pipeline-recovery.mjs`: a mispredicted parent; every younger descendant becomes stale automatically.
- `compare-trace.mjs`: evaluates multiple predictors with a warm-up window.

The `data/predictors/` folder contains 18 deterministic synthetic JSONL workloads (8,192 branches each; 147,456 total) and `data/predictors/manifest.json`. They exercise fixed bias, alternating outcomes, loops, local/global/long history, path correlation, aliasing, phase changes, fetch blocks, call/return, register-related and memory-related contexts. They are regression workloads, not a published benchmark suite.

Run a synthetic benchmark:

```bash
npm run benchmark:synthetic -- --trace alternating --predictors always-not-taken,bimodal-2bit,gshare --warmup 256 --limit 4096
```

`--trace` accepts a workload name from the manifest or a JSONL file path. `--predictors` accepts a comma-separated list of IDs. The script prints per-candidate branch count, accuracy, mispredictions, optional MPKI and storage estimate.

## 8. TypeScript types exported by the package root

These types are compile-time contracts; they are not extra runtime entry points:

| Type | Meaning |
|---|---|
| `BranchInput` | Minimal static branch details passed to `predict()`. |
| `PredictionTicket` | Immutable opaque handle returned by `predict()` and consumed by `update()`. |
| `PipelineBranchPredictorOptions` | Predictor config and declared input capabilities for a live session. |
| `PipelinePredictionReport` | Live predictor ID, aggregate `stats`, outstanding ticket count and optional MPKI. See the complete field breakdown in section 3. |
| `PredictorSelection` | Predictor ID plus optional config for comparisons. |
| `ResolvedBranchInput` | Branch data plus actual direction and optional cycle/event data for a trace. |
| `BenchmarkOptions` | Warm-up, measured window, MPKI, per-PC and storage settings. |
| `ComparisonResult` | One candidate's measured statistics, warm-up/measurement counts, optional MPKI and optional storage estimate. See section 6. |
| `PredictorConfig` | Read-only map of predictor-specific configuration values. |
| `PredictorInputEvent` | Union of the typed optional input-event families. |
| `PredictorInputFeature` | Signal-capability names used by `availableInputs`. |
| `PredictorStatsSnapshot` | Immutable totals and optional per-PC statistics: issued, resolved, correct, mispredicted, squashed, accuracy and misprediction rate. |
| `PredictorStorageEstimate` | Logical bit/byte estimate plus baseline values and assumptions. |

## 9. Practical integration checklist

- Create one `PipelineBranchPredictor` instance per simulated pipeline and selected algorithm.
- During fetch, call `predict()` once for each conditional branch and use the returned `predictedNextAddress`.
- Keep each returned ticket attached to that dynamic branch instance inside the simulator.
- During execute, call `update(ticket, actualTaken)` once, in fetch order.
- Do not call `update()` for a ticket after it has been squashed.
- Supply the correct MIPS32 target address and decoded opcode. The library assumes 4-byte aligned MIPS32 instructions for `PC + 4`.
- Only declare `availableInputs` that the simulator can really provide; send their events in program order.
- Keep research predictors' source limitations and verification labels in view before making accuracy or hardware claims.
- Use `npm test` before sharing a change with the team.
