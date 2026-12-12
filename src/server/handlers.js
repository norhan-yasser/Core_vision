import { assemble } from "../parser/index.js";
import { execute } from "../exec/index.js";
import { createPredictor, runOnTrace, PREDICTOR_NAMES } from "../predictors/index.js";
import { SAMPLES } from "../samples/index.js";
import { createPipeline, computeMetrics } from "../pipeline/index.js";

const TABLE_SIZES = [8, 16, 32, 64];

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const ok = (body) => ({ status: 200, body: { ok: true, ...body } });

function fail(e) {
  if (e instanceof ApiError) {
    const error = { code: e.code, message: e.message };
    if (e.details) error.details = e.details;
    return { status: e.status, body: { ok: false, error } };
  }
  const code = String(e.message).split(":")[0];
  if (["STEP_LIMIT", "CYCLE_LIMIT", "RUNTIME_ERROR", "UNKNOWN_PREDICTOR"].includes(code)) {
    return { status: 400, body: { ok: false, error: { code, message: e.message } } };
  }
  return { status: 500, body: { ok: false, error: { code: "INTERNAL_ERROR", message: e.message } } };
}

const safe = (fn) => (body = {}) => { try { return fn(body); } catch (e) { return fail(e); } };

function requireSource(body) {
  if (typeof body.source !== "string" || !body.source.trim()) {
    throw new ApiError(400, "EMPTY_SOURCE", "Write a program first.");
  }
  return body.source;
}

function checkConfig(config = {}) {
  if (config.tableSize !== undefined && !TABLE_SIZES.includes(config.tableSize)) {
    throw new ApiError(400, "INVALID_CONFIG", `tableSize must be one of ${TABLE_SIZES.join(", ")}`);
  }
  if (config.historyBits !== undefined && !(Number.isInteger(config.historyBits) && config.historyBits >= 1 && config.historyBits <= 8)) {
    throw new ApiError(400, "INVALID_CONFIG", "historyBits must be an integer from 1 to 8");
  }
  if (config.forwarding !== undefined && typeof config.forwarding !== "boolean") {
    throw new ApiError(400, "INVALID_CONFIG", "forwarding must be true or false");
  }
  return config;
}

function checkPredictors(names) {
  if (!Array.isArray(names) || names.length === 0) {
    throw new ApiError(400, "UNKNOWN_PREDICTOR", "Pick at least one predictor.");
  }
  const bad = names.filter((n) => !PREDICTOR_NAMES.includes(n));
  if (bad.length) throw new ApiError(400, "UNKNOWN_PREDICTOR", `Unknown predictor: ${bad.join(", ")}`);
  return names;
}

function compileOrFail(source) {
  const program = assemble(source);
  if (program.errors.length) {
    throw new ApiError(400, "COMPILE_ERROR", "The program has errors.", program.errors);
  }
  return program;
}

const sameRegisters = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);

export const samples = safe(() => ({
  status: 200,
  body: SAMPLES.map(({ id, name, description, source }) => ({ id, name, description, source })),
}));

export const compile = safe((body) => {
  const program = compileOrFail(requireSource(body));
  return ok({
    instructions: program.instructions,
    symbols: program.symbols,
    data: program.data,
    stats: { instructions: program.instructions.length, labels: Object.keys(program.symbols).length },
  });
});

export const run = safe((body) => {
  const source = requireSource(body);
  const names = checkPredictors(body.predictors);
  const config = checkConfig(body.config);
  const program = compileOrFail(source);
  const ex = execute(program, body.maxSteps ?? 10000);

  const results = names.map((name) => ({ predictor: name, ...runOnTrace(createPredictor(name, config), ex.trace) }));
  const ranking = [...results].sort((a, b) => b.accuracy - a.accuracy).map((r) => r.predictor);

  return ok({
    program: { instructions: program.instructions },
    execution: { instructionsExecuted: ex.instructionsExecuted, steps: ex.steps, finalRegisters: ex.finalRegisters },
    trace: ex.trace,
    results,
    ranking,
    winner: ranking[0],
  });
});

function runPipelineOnce(program, name, config, maxCycles) {
  return createPipeline({ program, predictor: createPredictor(name, config), config }).run(maxCycles);
}

export const pipeline = safe((body) => {
  const source = requireSource(body);
  const name = body.predictor ?? "twoBit";
  checkPredictors([name]);
  const config = checkConfig(body.config);
  const program = compileOrFail(source);

  const result = runPipelineOnce(program, name, config, body.maxCycles ?? 10000);
  const reference = execute(program);
  const matchesReference = sameRegisters(result.final.registers, reference.finalRegisters);
  if (!matchesReference) {
    throw new ApiError(500, "PIPELINE_MISMATCH", "Pipeline result differs from the reference execution.");
  }

  return ok({
    program: { instructions: program.instructions },
    snapshots: result.snapshots,
    metrics: computeMetrics(result),
    final: result.final,
    check: { matchesReference },
  });
});

export const pipelineCompare = safe((body) => {
  const source = requireSource(body);
  const names = checkPredictors(body.predictors);
  const config = checkConfig(body.config);
  const program = compileOrFail(source);

  const results = names.map((name) => ({
    predictor: name,
    metrics: computeMetrics(runPipelineOnce(program, name, config, body.maxCycles ?? 10000)),
  }));
  const winner = results.reduce((a, b) => (b.metrics.totalCycles < a.metrics.totalCycles ? b : a)).predictor;
  return ok({ results, winner });
});
