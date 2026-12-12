/**
 * Predictor Storage Estimator.
 *
 * Estimates logical hardware-style storage bits for supported predictor organizations while documenting simplifying assumptions.
 */
import type { PredictorConfig } from '../core/types/PredictorConfig.js';
import { getPredictorMetadata } from '../registry/PredictorCatalog.js';

/** Result of a logical storage estimate and the assumptions used to calculate it. */
export interface PredictorStorageEstimate {
  readonly predictorId: string;
  readonly estimatedBits: number;
  readonly estimatedBytes: number;
  readonly exact: false;
  /** Published reference total for the canonical profile, when the paper reports one. */
  readonly publishedBaselineBits?: number;
  readonly publishedBaselineBytes?: number;
  readonly assumptions: readonly string[];
}

function integer(config: PredictorConfig, key: string, fallback: number): number {
  const value = config[key] ?? fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new RangeError(`${key} must be a positive integer.`);
  return value;
}

function tageBits(config: PredictorConfig, entries: number, historyBits: number, tagBits: number, defaultBanks: number, defaultTaggedTableSize = 128): number {
  const taggedTables = integer(config, 'taggedTables', defaultBanks);
  if (taggedTables > 48) throw new RangeError('taggedTables must be at most 48.');
  const taggedTableSize = integer(config, 'taggedTableSize', defaultTaggedTableSize);
  if (taggedTableSize < 8 || taggedTableSize > 4096 || (taggedTableSize & (taggedTableSize - 1)) !== 0) throw new RangeError('taggedTableSize must be a power of two between 8 and 4096.');
  // Base counters are 2-bit bimodal; tagged counters use the signed range -4..3 (3 bits).
  return historyBits + entries * 2 + taggedTables * taggedTableSize * (tagBits + 3 + 2 + 1);
}

/** Estimates logical predictor storage, not JavaScript object/runtime overhead or real hardware latency. */
export function estimatePredictorStorage(id: string, config: PredictorConfig = {}): PredictorStorageEstimate {
  const metadata = getPredictorMetadata(id);
  if (!metadata) throw new Error(`Unknown predictor id: ${id}`);
  if (!metadata.enabled) throw new Error(`Cannot estimate a disabled predictor: ${id}`);
  const entries = integer(config, 'tableSize', Number(metadata.defaultConfig.tableSize ?? 256));
  if (entries < 2 || entries > 65536) throw new RangeError('tableSize must be between 2 and 65536.');
  if ((entries & (entries - 1)) !== 0) throw new RangeError('tableSize must be a power of two.');
  const historyBits = integer(config, 'historyBits', Number(metadata.defaultConfig.historyBits ?? 8));
  if (historyBits > 8192) throw new RangeError('historyBits must be at most 8192.');
  const counterBits = integer(config, 'counterBits', Number(metadata.defaultConfig.counterBits ?? 2));
  if (counterBits > 8) throw new RangeError('counterBits must be at most 8.');
  const tagBits = integer(config, 'tagBits', Number(metadata.defaultConfig.tagBits ?? 8));
  if (tagBits < 4 || tagBits > 16) throw new RangeError('tagBits must be between 4 and 16.');
  const assumptions: string[] = [
    'Excludes JavaScript object headers, Map/array allocator overhead, alignment, and runtime metadata.',
    'Reports logical hardware-style storage bits only; it is not a prediction-latency measurement.',
  ];
  let bits: number;
  let publishedBaselineBits: number | undefined;
  switch (id) {
    case 'always-taken': case 'always-not-taken': case 'btfnt': case 'opcode-heuristic': case 'static-loop': case 'cfg-probability': case 'compiler-hint': case 'profile-guided':
      bits = 0; assumptions.push('Stateless static policy; external metadata storage is excluded.'); break;
    case 'one-bit-bht': bits = entries; break;
    case 'bimodal-2bit': bits = entries * 2; break;
    case 'n-bit-counter': bits = entries * counterBits; break;
    case 'gag':
      bits = historyBits + (2 ** historyBits) * 2;
      assumptions.push('Yeh–Patt GAg: one 18-bit GHR and 2^18 two-bit A2 counters.');
      break;
    case 'gap': {
      const bptBytes = integer(config, 'bptBytes', 1024);
      if (bptBytes !== 1024 || historyBits !== 8) throw new RangeError('Pan GAp is fixed to the published 1-KiB, (8,2) configuration.');
      bits = 8 + bptBytes * 8;
      assumptions.push('Pan et al. (8,2): a 1-KiB BPT containing 4096 two-bit correlation counters plus an 8-bit global path-history register.');
      break;
    }
    case 'gshare': case 'gselect':
      bits = historyBits + entries * counterBits;
      break;
    case 'pag': case 'pap': {
      const bhtEntries = integer(config, 'bhtEntries', 1024);
      const associativity = integer(config, 'bhtAssociativity', 4);
      if (bhtEntries !== 1024 || associativity !== 4) throw new RangeError('Yeh–Patt practical PAg/PAp estimates use a 1024-entry four-way BHT.');
      const setCount = bhtEntries / associativity;
      const addressBits = 30; // 32-bit MIPS word addresses after dropping PC[1:0].
      const tagWidth = addressBits - Math.log2(setCount);
      const lruStates = Array.from({ length: associativity }, (_, index) => index + 1)
        .reduce((product, value) => product * value, 1);
      const lruBitsPerSet = Math.ceil(Math.log2(lruStates));
      const bhtBits = bhtEntries * (tagWidth + historyBits + 1) + setCount * lruBitsPerSet;
      const phtCounters = id === 'pag'
        ? (2 ** historyBits)
        : bhtEntries * (2 ** historyBits);
      bits = bhtBits + phtCounters * 2;
      assumptions.push(`Yeh–Patt ${id.toUpperCase()}: tagged 1024-entry four-way BHT, ${tagWidth}-bit tags, ${lruBitsPerSet} true-LRU bits per set, and ${id === 'pag' ? 'one shared' : 'one private per resident BHT entry'} A2 PHT.`);
      assumptions.push('Logical 32-bit MIPS word-address tag width is used; hardware valid-state and set-LRU bits are included.');
      break;
    }
    case 'tournament': bits = historyBits + entries * 6; assumptions.push('Three 2-bit tables: local, global, and selector.'); break;
    case 'agree': bits = historyBits + entries * (2 + counterBits); break;
    case 'bi-mode': bits = historyBits + entries * (2 + 2 * 2); break;
    case 'yags': bits = historyBits + entries * (2 + 2 * (tagBits + 2 + 1)); assumptions.push('Assumes two full-size exception arrays, each with tag, 2-bit counter, and valid bit.'); break;
    case 'skewed': bits = historyBits + entries * 6; assumptions.push('Three 2-bit counter banks.'); break;
    case 'path-based': bits = historyBits + 64 + entries * counterBits; break;
    case 'loop': bits = historyBits + entries * (2 + 32 + 32 + 2); assumptions.push('Approximate loop table: 2-bit fallback, 32-bit learned trip count, 32-bit current/observed iteration state, and 2-bit confidence per branch slot.'); break;
    case 'perceptron': {
      const perceptrons = integer(config, 'perceptronCount', Number(metadata.defaultConfig.perceptronCount ?? entries));
      const threshold = integer(config, 'threshold', Math.floor(1.93 * historyBits + 14));
      const signedWeightBits = 1 + Math.ceil(Math.log2(threshold));
      bits = historyBits + perceptrons * (historyBits + 1) * signedWeightBits;
      assumptions.push(`Counts ${signedWeightBits}-bit signed weights per Jiménez-Lin's threshold-derived width; JS Int16Array storage overhead is excluded.`);
      break;
    }
    case 'local-perceptron': bits = entries * historyBits + entries * (historyBits + 1) * 16; assumptions.push('Assumes tableSize local history entries and Int16 weight vectors.'); break;
    case 'hashed-perceptron': {
      const perspectives = integer(config, 'perspectives', 4);
      if (perspectives > 8) throw new RangeError('perspectives must be at most 8.');
      bits = historyBits + perspectives * entries * (historyBits + 1) * 8;
      assumptions.push('Uses Int8 signed weights in each independent hash perspective.');
      break;
    }
    case 'piecewise-linear': {
      const pieces = integer(config, 'pieces', 4);
      if (pieces > 16) throw new RangeError('pieces must be at most 16.');
      bits = historyBits + pieces * entries * (historyBits + 1) * 8;
      assumptions.push('Counts one Int8 linear model per PC entry and piece.');
      break;
    }
    case 'gehl': {
      const banks = integer(config, 'historyTables', 6);
      if (banks > 12) throw new RangeError('historyTables must be at most 12.');
      if (counterBits < 2) throw new RangeError('GEHL signed counters require at least 2 bits.');
      bits = historyBits + banks * entries * counterBits;
      assumptions.push('Counts geometric-history signed counter tables and the global history register.');
      break;
    }
    case 'o-gehl': {
      const banks = integer(config, 'historyTables', 8);
      if (banks !== 8) throw new RangeError('O-GEHL reference profile requires exactly eight predictor tables.');
      if (entries < 2) throw new RangeError('O-GEHL main table size must be at least two entries.');
      const t1Entries = Math.floor(entries / 2);
      const t7TagEntries = Math.floor(entries / 2);
      // T0/T1 are 5-bit; T2-T7 are 4-bit. T1 and the T7 alias-tag
      // structure each have half the main table's number of entries.
      const tableBits = entries * 5 + t1Entries * 5 + (6 * entries * 4) + t7TagEntries;
      bits = historyBits + tableBits;
      assumptions.push(`Uses the published 8-table O-GEHL geometry: T0=${entries}×5b, T1=${t1Entries}×5b, T2-T7=${entries}×4b each, and ${t7TagEntries} one-bit T7 alias tags.`);
      assumptions.push('The table organization is 64 Kbit at the default 2048-entry main size; the configured global-history register is counted separately. Index gates, path history and hardware pipeline registers are not included.');
      break;
    }
    case 'tage': case 'l-tage': case 'tage-sc': case 'tage-sc-l': {
      if (id === 'tage-sc') {
        // CBP-NG 2025 Seznec profile: 28 logical histories interleaved over
        // 28 physical banks, 1,024 sets × two partial-skewed ways per bank.
        const taggedTables = integer(config, 'taggedTables', 28);
        const taggedTableSize = integer(config, 'taggedTableSize', 2048);
        if (entries !== 32768 || historyBits !== 5000 || tagBits !== 14
          || taggedTables !== 28 || taggedTableSize !== 2048) {
          throw new RangeError('TAGE-SC storage estimate is fixed to the CBP-NG 2025 28-bank author profile.');
        }
        const taggedEntryBits = 28 * 1024 * 2 * (14 + 3 + 2);
        const bimodalBits = 32768 + (16384 * 2);
        const tageHistoryBits = 5000 + 27;
        const allocationStateBits = 3 * 7 * (7 * 64 + 1) + 8 + 32 + 12;
        const tageCoreBits = taggedEntryBits + bimodalBits + tageHistoryBits + allocationStateBits;
        bits = tageCoreBits;
        assumptions.push(`CBP-NG 2025 Seznec TAGE core: ${taggedEntryBits.toLocaleString('en-US')} bits for 28 physical banks × 1,024 sets × two ways × (14-bit tag + 3-bit counter + 2-bit usefulness).`);
        assumptions.push(`Counts ${bimodalBits.toLocaleString('en-US')} bimodal bits (32,768 prediction bits plus 16,384 shared two-bit hysteresis counters), ${tageHistoryBits.toLocaleString('en-US')} direction/path-history bits, and ${allocationStateBits.toLocaleString('en-US')} allocation/aging/PRNG state bits.`);
      } else {
        const defaultBanks = id === 'tage' ? 4 : 8;
        const defaultTaggedSize = Number(metadata.defaultConfig.taggedTableSize ?? 128);
        bits = tageBits(config, entries, historyBits, tagBits, defaultBanks, defaultTaggedSize);
      }
      if (id === 'l-tage' || id === 'tage-sc-l') {
        const loopEntries = id === 'tage-sc-l' ? 8 : entries;
        bits += loopEntries * (10 + 10 + 10 + 4 + 4 + 1) + 7;
        assumptions.push(id === 'tage-sc-l'
          ? 'Counts the CBP-2016 8KB loop table (8 entries: 10-bit tag, 10-bit trip count, 10-bit current count, 4-bit confidence, 4-bit age and direction) plus the 7-bit loop chooser.'
          : 'Approximate LTAGE loop table; iteration, tag, confidence and age widths are simplified.');
      }
      if (id === 'tage-sc') {
        // CBP-NG 2025 active Seznec corrector: 25 GEHL banks × 2048 plus
        // one PHIST bank × 1024, all with 6-bit counters; 12,996 bias/IMLI
        // entries, four 32-entry extra-weight arrays and update thresholds.
        const gehlEntries = 25 * 2048 + 1024;
        const gehlBits = gehlEntries * 6;
        const biasEntries = 4 + 2048 + 2048 + 128 + 64 + 512 + 4 * 2048;
        const biasBits = biasEntries * 6;
        const extraWeightBits = 4 * 32 * 6;
        const thresholdBits = 2 * 32 * 11 + 15;
        const auxiliaryHistoryBits = 5 * 64 + 27 + 52 + 64 + 4 * 11 + 4 * 11 + 18
          + 128 * 25 + 32 * 30 + 32 * 17 + 16 * 45;
        bits += gehlBits + biasBits + extraWeightBits + thresholdBits + auxiliaryHistoryBits;
        assumptions.push(`CBP-NG 2025 SC table accounting: ${gehlBits.toLocaleString('en-US')} GEHL bits (${gehlEntries.toLocaleString('en-US')} counters; PHIST table is 1,024 entries), ${biasBits.toLocaleString('en-US')} bias/IMLI bits, ${extraWeightBits} extra-weight bits and ${thresholdBits} threshold bits.`);
        assumptions.push(`Adds approximately ${auxiliaryHistoryBits.toLocaleString('en-US')} bits for 256-byte region history, TAGE path history, global/forward/backward histories, IMLI state and four local-history families. The 5,000-bit direction history is already included in the TAGE core estimate.`);
        assumptions.push('The TAGE component uses the source-derived physical geometry; SC/auxiliary-history counts remain logical estimates. This is not a claim of whole-simulator parity or measured hardware area.');
      } else if (id === 'tage-sc-l') {
        // CBP-2016 8KB Statistical Corrector parameters from the public gem5
        // Seznec implementation: 7 GEHL banks, 3 bias banks, 4 weight arrays,
        // update thresholds, local/global/IMLI history state and two choosers.
        const gehlBits = 7 * 128 * 6;
        const biasBits = 3 * 128 * 6;
        const weightBits = 4 * 8 * 6;
        const thresholdBits = 64 * 8 + 12;
        const historyBitsSc = 6 + 16 + 8 + 64 * 6 + 14;
        bits += gehlBits + biasBits + weightBits + thresholdBits + historyBitsSc;
        assumptions.push(`CBP-2016 8KB SC approximation: ${gehlBits} GEHL bits, ${biasBits} bias bits, ${weightBits} weight bits, ${thresholdBits} threshold bits and ${historyBitsSc} local/global/IMLI history and chooser bits.`);
        assumptions.push('The enclosing TAGE core remains generic; this estimate does not reproduce the 30-table 8KB interleaved hardware layout or exact physical banking.');
      }
      if (id !== 'tage-sc') assumptions.push('TAGE-family estimate uses tagged entries with partial tag, signed counter, usefulness and valid metadata; extension components are simplified.');
      break;
    }
    case 'mpp': {
      // Submission 53 author profile: one 2K-entry bank and 32 4K-entry
      // banks (133,120 six-bit weights), plus 46,843 history/state bits.
      // The Bloom filters, TAGE-SC-L and 24-state combiner are in combine.h
      // and are intentionally excluded from the standalone MPP core estimate.
      const weightEntries = 2_048 + 32 * 4_096;
      const authorHistoryBits = 46_843;
      bits = weightEntries * 6 + authorHistoryBits;
      assumptions.push('Exact CBP-6 2025 submission 53 MPP-core geometry: 33 six-bit weight banks sized [2048, 4096 × 32] = 133,120 weights, plus the author-computed 46,843-bit history/state budget.');
      assumptions.push('Excludes the two one-sided Bloom filters, TAGE-SC-L, and the 24-state hybrid combiner from combine.h; these belong to the enclosing MPP/TAGE system, not the standalone MPP core.');
      assumptions.push('Excludes JavaScript object headers, typed-array allocation overhead and per-prediction simulator context. This is logical author-profile storage, not a CBP benchmark score or full 192-KiB hybrid total.');
      break;
    }
    case 'mpp-tage': {
      const perspectives = integer(config, 'perspectives', 33);
      const rows = integer(config, 'mppTableSize', 1024);
      const banks = integer(config, 'taggedTables', 8);
      const weights = perspectives * rows * 6;
      const localHistory = rows * historyBits;
      const pathHistory = 512 * 30;
      const oneSidedFilters = 2 * 3 * (1 << 15);
      const correctorTables = integer(config, 'correctorTables', 4);
      const correctorLimit = integer(config, 'correctorCounterLimit', 15);
      const scCounterBits = Math.ceil(Math.log2(2 * correctorLimit + 1));
      const statisticalCorrector = (correctorTables + 4) * entries * scCounterBits
        + entries * 32 + entries * 12 + 128;
      const loopTable = entries * (14 + 14 + 14 + 2 + 8 + 1);
      const adaptiveCombiner = 24 * 64 * 3 + 24 * 2 * 64;
      bits = tageBits(config, entries, historyBits, tagBits, banks)
        + weights + localHistory + pathHistory + oneSidedFilters
        + statisticalCorrector + loopTable + adaptiveCombiner;
      assumptions.push(`Approximate TypeScript MPP-TAGE footprint: TAGE core, ${perspectives} six-bit MPP weight banks, local/path histories, both 24-KiB total one-sided-branch filters, the compact statistical corrector, loop table and adaptive combiner.`);
      assumptions.push('Dynamic instruction operand snapshots, JS container overhead and some threshold/replacement metadata are excluded; this is not the original CBP-2025 192-KiB accounting.');
      break;
    }
    case 'morsl': {
      const banks = integer(config, 'taggedTables', 8);
      const taggedEntries = integer(config, 'taggedTableSize', 1024);
      bits = entries * 2 + banks * taggedEntries * (tagBits + 3 + 1 + 1) + 8 * 128 * 5 + 2048 * 2 + historyBits;
      assumptions.push('Approximate MORSL footprint: bimodal base, eight tagged geometric-history banks, rank-bias correction, lazy-access filters and global history. The 37.5-KiB published HARCOM configuration is not claimed.');
      break;
    }
    case 'runlts': {
      const banks = integer(config, 'taggedTables', 10);
      bits = tageBits(config, entries, historyBits, tagBits, banks) + 4096 * 5;
      assumptions.push('Approximate RUNLTS footprint: TAGE-SC-derived tables plus a register-value RBias table; exact hierarchical table orchestration is not bit-accurate.');
      break;
    }
    case 'rabt': {
      bits = tageBits(config, entries, historyBits, tagBits, 15) + 256 * 8;
      assumptions.push('Approximate RABT footprint: 15 geometric TAGE banks, bimodal base and block-rank/previous-block secondary identity state.');
      break;
    }
    case 'offset-free-tage-sc': {
      bits = tageBits(config, entries, historyBits, tagBits, 8) + 4096 * 2 + 2 * 2048 * 6;
      assumptions.push('Approximate Offset-Free TAGE-SC footprint: rank-indexed GShare, eight TAGE banks, PC bias and path-history correctors.');
      break;
    }
    case 'ahead-pipelined-tage': {
      bits = tageBits(config, entries, historyBits, tagBits, 10);
      assumptions.push('Approximate ahead-pipelined TAGE footprint: bimodal base and ten tagged geometric-history tables; timing/energy pipeline latches are excluded.');
      break;
    }
    default: throw new Error(`Storage model is not defined for predictor: ${id}`);
  }
  if (!Number.isSafeInteger(bits) || bits < 0) throw new RangeError('Storage estimate exceeds safe integer range.');
  return Object.freeze({ predictorId: id, estimatedBits: bits, estimatedBytes: Math.ceil(bits / 8), exact: false, ...(publishedBaselineBits === undefined ? {} : { publishedBaselineBits, publishedBaselineBytes: Math.ceil(publishedBaselineBits / 8) }), assumptions: Object.freeze(assumptions) });
}
