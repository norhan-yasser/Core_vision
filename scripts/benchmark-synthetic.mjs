#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { resolve, isAbsolute, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CompareBranchPredictors } from '../dist/predictors/index.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TRACE = 'bimodal-mix';
const DEFAULT_PREDICTORS = ['always-not-taken', 'bimodal-2bit', 'gshare', 'tage'];

function printHelp() {
  console.log(`Usage: npm run benchmark:synthetic -- [options]

Options:
  --trace <name|path>        Workload name from data/predictors/manifest.json or a JSONL file path.
  --predictors <id,id,...>   Comma-separated predictor IDs.
  --warmup <count>           Initial branches trained but excluded from metrics (default: 0).
  --limit <count>            Maximum branches measured after warm-up (default: remainder).
  --instructions <count>     Retired instructions in the measured window; enables MPKI.
  --help                     Show this help.

Default trace: ${DEFAULT_TRACE}
Default predictors: ${DEFAULT_PREDICTORS.join(', ')}`);
}

function parseArgs(argv) {
  const result = {
    trace: DEFAULT_TRACE,
    predictors: DEFAULT_PREDICTORS,
    warmup: 0,
    limit: undefined,
    instructions: undefined,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const readValue = () => {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}.`);
      index += 1;
      return value;
    };

    switch (arg) {
      case '--help':
      case '-h':
        result.help = true;
        break;
      case '--trace':
        result.trace = readValue();
        break;
      case '--predictors':
        result.predictors = readValue().split(',').map((id) => id.trim()).filter(Boolean);
        if (result.predictors.length === 0) throw new Error('--predictors must contain at least one ID.');
        break;
      case '--warmup':
        result.warmup = parseCount(readValue(), '--warmup');
        break;
      case '--limit':
        result.limit = parseCount(readValue(), '--limit');
        break;
      case '--instructions':
        result.instructions = parseCount(readValue(), '--instructions');
        break;
      default:
        throw new Error(`Unknown option: ${arg}. Use --help for usage.`);
    }
  }
  return result;
}

function parseCount(value, optionName) {
  if (!/^\d+$/.test(value)) throw new Error(`${optionName} must be a non-negative integer.`);
  const count = Number(value);
  if (!Number.isSafeInteger(count)) throw new Error(`${optionName} is outside the safe integer range.`);
  return count;
}

async function resolveTracePath(traceArgument) {
  const manifestPath = resolve(ROOT, 'data/predictors/manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const workload = manifest.workloads.find((item) => item.name === traceArgument);
  if (workload) return resolve(ROOT, 'data/predictors', workload.file);

  const candidate = isAbsolute(traceArgument)
    ? traceArgument
    : resolve(process.cwd(), traceArgument);
  if (candidate.endsWith('.jsonl')) return candidate;

  throw new Error(`Unknown workload "${traceArgument}". Use a manifest workload name or a .jsonl path.`);
}

async function readTrace(path) {
  const content = await readFile(path, 'utf8');
  const rows = [];
  for (const [lineIndex, line] of content.split(/\r?\n/).entries()) {
    if (line.trim().length === 0) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      throw new Error(`Invalid JSON on ${basename(path)} line ${lineIndex + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return rows;
}

function printResults(results, tracePath) {
  console.log(`\nTrace: ${tracePath}`);
  console.table(results.map((result) => ({
    predictor: result.predictorId,
    measuredBranches: result.measuredBranches,
    accuracyPercent: Number(result.stats.accuracy.toFixed(3)),
    mispredictions: result.stats.mispredictions,
    mpki: result.mpki === undefined ? '—' : Number(result.mpki.toFixed(3)),
    estimatedStorageBytes: result.storage?.estimatedBytes ?? '—',
    storageNote: result.storageError ?? '',
  })));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  const tracePath = await resolveTracePath(args.trace);
  const trace = await readTrace(tracePath);
  if (args.warmup > trace.length) throw new Error('--warmup cannot exceed the trace length.');
  const measuredBranches = args.limit === undefined
    ? trace.length - args.warmup
    : Math.min(args.limit, trace.length - args.warmup);
  if (args.instructions !== undefined && args.instructions < measuredBranches) {
    throw new Error('--instructions cannot be smaller than the measured branch count.');
  }

  const comparison = new CompareBranchPredictors(
    args.predictors,
    {
      warmupBranches: args.warmup,
      measuredBranches,
      ...(args.instructions === undefined ? {} : { measuredInstructionCount: args.instructions }),
    },
  );
  const results = comparison.compare(trace);
  printResults(results, tracePath);
}

main().catch((error) => {
  console.error(`Benchmark failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
