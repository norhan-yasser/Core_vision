/**
 * CBP-NG 2025 Seznec TAGE core.
 *
 * This is kept separate from the generic TAGE core and the CBP-2016 TAGE-SC-L
 * profile because the 2025 source uses a different 28-table interleaving,
 * two-way partial-skewed indexing, path folding, bimodal organization and
 * allocation/usefulness lifecycle.
 *
 * The equations and table geometry are translated from the public
 * AmpereComputing/cbp-ng `seznec_cbp2025.h` source (accessed 2026-12-05).
 * Exact complete-simulator equivalence is not claimed: the outer engine has a
 * different speculative event/recovery scheduler and does not reproduce the
 * author's full trace-reader timing environment.
 */
import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import type { TageToken } from './TAGECore.js';

const NHIST = 28;
const NBANK = 28;
const LOGG = 10;
const LOGB = 15;
const TBITS = 14;
const ASSOC = 2;
const LOGASSOC = 1;
const PHISTWIDTH = 27;
const UMAX = 3;
const BORNTICK = 4096;
const HISTORY_BUFFER_BITS = 8192;
const HISTORY_MASK = (1n << BigInt(HISTORY_BUFFER_BITS)) - 1n;
const PHIST_MASK = (1n << BigInt(PHISTWIDTH)) - 1n;
const PHYSICAL_BANK_ENTRIES = (1 << LOGG) * ASSOC;
const PHYSICAL_ENTRIES = NBANK * PHYSICAL_BANK_ENTRIES;

interface TaggedEntry {
    tag: number;
    counter: number;
    useful: number;
}

interface CBP2025TokenContext {
    readonly pcWord: number;
    readonly pathHistory: bigint;
    readonly directionHistory: bigint;
    readonly historyCursor: number;
    readonly physicalBaseIndices: readonly number[];
    readonly physicalWay1Indices: readonly number[];
    readonly providerAssoc: number;
    readonly alternateAssoc: number;
    readonly highConfidenceAssoc: number;
    readonly highConfidenceBank: number;
}

export interface CBP2025FoldedTAGEHistory {
    readonly index: readonly number[];
    readonly tag13: readonly number[];
    readonly tag14: readonly number[];
}

export interface CBP2025TAGEGeometry {
    readonly logicalTables: number;
    readonly physicalBanks: number;
    readonly ways: number;
    readonly indexBitsPerWay: number;
    readonly tagBits: number;
    readonly baseEntries: number;
    readonly basePredictionBits: number;
    readonly baseHysteresisEntries: number;
    readonly logicalTaggedEntriesPerTable: number;
    readonly physicalTaggedEntries: number;
    readonly historyLengths: readonly number[];
    readonly pathHistoryBits: number;
    readonly directionBitsPerControlFlowEvent: number;
    readonly partialSkewedAssociativity: true;
    readonly replacementSkewMove: true;
}

/** Source's geometric vector, reordered to the 28-bank CBP-2025 layout. */
export function getCBP2025TAGEHistoryLengths(): number[] {
    const geometric = new Array<number>(37).fill(0);
    geometric[1] = 3;
    for (let index = 2; index <= 36; index++) {
        geometric[index] = Math.floor(3 * Math.pow(1000 / 3, (index - 1) / 35) + 0.5);
    }
    for (let index = 2; index <= 36; index++) {
        if (geometric[index]! <= geometric[index - 1]! + 1) {
            geometric[index] = geometric[index - 1]! + 1;
        }
    }
    const reordered = [
        ...[1, 3, 5, 7].map((index) => geometric[index]!),
        ...Array.from({ length: 20 }, (_, offset) => geometric[9 + offset]!),
        ...[30, 32, 34, 36].map((index) => geometric[index]!),
    ];
    return reordered.map((length) => length * 5);
}

const HISTORY_LENGTHS = getCBP2025TAGEHistoryLengths();

function maskBigInt(bits: number): bigint {
    return bits <= 0 ? 0n : (1n << BigInt(bits)) - 1n;
}

/** The author's F(A,size,bank) path-history folding function. */
export function cbp2025PathFold(pathHistory: bigint, size: number, bank: number): number {
    const value = pathHistory & maskBigInt(size);
    const mask = maskBigInt(LOGG);
    const a1 = value & mask;
    let a2 = value >> BigInt(LOGG);
    if (bank < LOGG) {
        a2 = ((a2 << BigInt(bank)) & mask) ^ (a2 >> BigInt(LOGG - bank));
    }
    let folded = a1 ^ a2;
    if (bank < LOGG) {
        folded = ((folded << BigInt(bank)) & mask) ^ (folded >> BigInt(LOGG - bank));
    }
    // Seznec returns A1 ^ A2 without a final LOGG-bit mask when bank >= LOGG;
    // the remaining high path-fold bits feed the final gindex/tag hashes.
    return Number(folded);
}

/** Replays the author's folded_history::update recurrence oldest-to-newest. */
export function cbp2025FoldedDirectionHistory(
    directionHistory: bigint,
    originalLength: number,
    compressedLength: number,
    retainedBits = 5000,
): number {
    if (originalLength <= 0 || compressedLength <= 0) return 0;
    const history = directionHistory & maskBigInt(retainedBits);
    const outputMask = maskBigInt(compressedLength);
    const outPoint = originalLength % compressedLength;
    let folded = 0n;
    for (let offset = retainedBits - 1; offset >= 0; offset--) {
        const incoming = (history >> BigInt(offset)) & 1n;
        const expiredOffset = offset + originalLength;
        const expired = expiredOffset < retainedBits
            ? (history >> BigInt(expiredOffset)) & 1n
            : 0n;
        folded = (folded << 1n) ^ incoming;
        folded ^= expired << BigInt(outPoint);
        folded ^= folded >> BigInt(compressedLength);
        folded &= outputMask;
    }
    return Number(folded);
}

/** Author gindex, returned as a ten-bit local index within one physical bank. */
export function cbp2025TageIndex(
    pcWord: number,
    oneBasedBank: number,
    directionHistory: bigint,
    pathHistory: bigint,
    historyLength = HISTORY_LENGTHS[oneBasedBank - 1]!,
): number {
    const logg = LOGG;
    const pathLength = Math.min(historyLength, PHISTWIDTH);
    const foldedIndex = cbp2025FoldedDirectionHistory(directionHistory, historyLength, 23);
    const pathFold = cbp2025PathFold(pathHistory, pathLength, oneBasedBank);
    const shift = Math.abs(logg - oneBasedBank) + 1;
    const pc = pcWord >>> 0;
    const index = (pc ^ (pc >>> shift) ^ foldedIndex ^ (foldedIndex >>> logg) ^ pathFold) >>> 0;
    return (index ^ (index >>> logg) ^ (index >>> (2 * logg))) & ((1 << logg) - 1);
}

/** Author gtag, returned as the full 14-bit partial tag. */
export function cbp2025TageTag(
    pcWord: number,
    oneBasedBank: number,
    directionHistory: bigint,
    pathHistory: bigint,
    historyLength = HISTORY_LENGTHS[oneBasedBank - 1]!,
): number {
    const pathLength = Math.min(historyLength, PHISTWIDTH);
    const pathFold = cbp2025PathFold(pathHistory, pathLength, oneBasedBank);
    const tagFold0 = cbp2025FoldedDirectionHistory(directionHistory, historyLength, 13);
    const tagFold1 = cbp2025FoldedDirectionHistory(directionHistory, historyLength, 14);
    const pc = pcWord >>> 0;
    let tag = (pc ^ (pc >>> 2)) | 0;
    tag = ((tag >> 1) ^ ((tag & 1) << 10) ^ pathFold) | 0;
    tag = (tag ^ tagFold0 ^ (tagFold1 << 1)) | 0;
    tag ^= tag >> TBITS;
    tag ^= tag >> (TBITS - 2);
    return tag & ((1 << TBITS) - 1);
}


function cbp2025TageIndexFromFolds(pcWord: number, oneBasedBank: number, foldedIndex: number, pathFold: number): number {
    const shift = Math.abs(LOGG - oneBasedBank) + 1;
    const pc = pcWord >>> 0;
    const index = (pc ^ (pc >>> shift) ^ foldedIndex ^ (foldedIndex >>> LOGG) ^ pathFold) >>> 0;
    return (index ^ (index >>> LOGG) ^ (index >>> (2 * LOGG))) & ((1 << LOGG) - 1);
}

function cbp2025TageTagFromFolds(pcWord: number, foldedTag13: number, foldedTag14: number, pathFold: number): number {
    const pc = pcWord >>> 0;
    let tag = (pc ^ (pc >>> 2)) | 0;
    tag = ((tag >> 1) ^ ((tag & 1) << 10) ^ pathFold) | 0;
    tag = (tag ^ foldedTag13 ^ (foldedTag14 << 1)) | 0;
    tag ^= tag >> TBITS;
    tag ^= tag >> (TBITS - 2);
    return tag & ((1 << TBITS) - 1);
}

function saturatingSigned(counter: number, taken: boolean, width: number): number {
    const minimum = -(1 << (width - 1));
    const maximum = (1 << (width - 1)) - 1;
    return Math.max(minimum, Math.min(maximum, counter + (taken ? 1 : -1)));
}

function clamp(value: number, minimum: number, maximum: number): number {
    return Math.max(minimum, Math.min(maximum, value));
}

/**
 * Advances the defined-width version of Seznec's CBP-NG 2025 MYRANDOM mixer.
 *
 * The author source stores the seed in a signed 32-bit `int` and performs
 * overflowing signed left-shift/add expressions. Those operations are not
 * portable C++ behavior. This helper states the intended two's-complement
 * 32-bit wrap explicitly while preserving arithmetic right shifts. The
 * history cursor and path history are the active, post-`history_update`
 * values; `tag4` is GTAG[4] from the prediction-time lookup.
 *
 * Exported for the independent C++ normalized-reference regression only; it
 * is not part of the package-root API.
 */
export function advanceCBP2025AuthorRandomSeed(
    seed: number,
    activePathHistory: bigint,
    activeHistoryCursor: number,
    predictionTimeTag4: number,
): number {
    let next = (seed + 1) | 0;
    next = (next + Number(activePathHistory & 0xffff_ffffn)) | 0;
    next = ((next >> 21) + (next << 11)) | 0;
    next = (next + activeHistoryCursor) | 0;
    next = ((next >> 10) + (next << 22)) | 0;
    next = (next + predictionTimeTag4) | 0;
    return next;
}

/**
 * Translated CBP-NG 2025 TAGE core. The whole 28-table logical layout is
 * globally interleaved over 28 physical banks with two partial-skewed ways.
 */
export class CBP2025TAGECore {
    readonly baseTableSize = 1 << LOGB;
    /** Logical entries per tagged table (1024 sets × 2 ways). */
    readonly taggedTableSize = PHYSICAL_BANK_ENTRIES;
    readonly historyLengths = [...HISTORY_LENGTHS];
    readonly tagBits = TBITS;
    readonly geometry: CBP2025TAGEGeometry = Object.freeze({
        logicalTables: NHIST,
        physicalBanks: NBANK,
        ways: ASSOC,
        indexBitsPerWay: LOGG,
        tagBits: TBITS,
        baseEntries: 1 << LOGB,
        basePredictionBits: 1 << LOGB,
        baseHysteresisEntries: 1 << (LOGB - 1),
        logicalTaggedEntriesPerTable: PHYSICAL_BANK_ENTRIES,
        physicalTaggedEntries: PHYSICAL_ENTRIES,
        historyLengths: Object.freeze([...HISTORY_LENGTHS]),
        pathHistoryBits: PHISTWIDTH,
        directionBitsPerControlFlowEvent: 5,
        partialSkewedAssociativity: true,
        replacementSkewMove: true,
    });

    private readonly bimodalPrediction = new Uint8Array(1 << LOGB);
    private readonly bimodalHysteresis = new Uint8Array(1 << (LOGB - 1));
    /** All 28 logical table views alias this single physical interleaved array. */
    private readonly physicalTaggedEntries: TaggedEntry[];
    private readonly tables: TaggedEntry[][];
    private readonly tokenContexts = new WeakMap<TageToken, CBP2025TokenContext>();

    private readonly countMiss11 = { value: -64 };
    private readonly count50Pc = new Int8Array(64 * 8);
    private readonly count16To31Pc = new Int8Array(64 * 8);
    private readonly count8To15Pc = new Int8Array(64 * 8);
    private readonly count50 = new Int8Array(8);
    private readonly count16To31 = new Int8Array(8);
    private readonly count8To15 = new Int8Array(8);
    private tick = 0;
    private tickHigh = 0;
    private seed = 0;

    constructor(config: Readonly<Record<string, unknown>> = {}) {
        this.assertReferenceConfiguration(config);
        this.bimodalHysteresis.fill(1);
        this.physicalTaggedEntries = Array.from({ length: PHYSICAL_ENTRIES }, () => ({
            tag: 0,
            counter: 0,
            useful: 0,
        }));
        this.tables = Array.from({ length: NHIST }, () => this.physicalTaggedEntries);
        this.count50Pc[0] = 7;
        this.count16To31Pc[0] = 7;
        this.count8To15Pc[0] = 7;
        this.count50[0] = 7;
        this.count16To31[0] = 7;
        this.count8To15[0] = 7;
    }

    private assertReferenceConfiguration(config: Readonly<Record<string, unknown>>): void {
        const expected: Record<string, number> = {
            tableSize: 1 << LOGB,
            historyBits: 5000,
            taggedTables: NHIST,
            taggedTableSize: PHYSICAL_BANK_ENTRIES,
            tagBits: TBITS,
        };
        for (const [key, value] of Object.entries(expected)) {
            const configured = config[key];
            if (configured !== undefined && configured !== value) {
                throw new RangeError(`CBP-NG 2025 TAGE uses the fixed author profile ${key}=${value}; received ${String(configured)}.`);
            }
        }
        const lengths = config.historyLengths;
        if (lengths !== undefined && (!Array.isArray(lengths)
            || lengths.length !== NHIST
            || lengths.some((length, index) => length !== HISTORY_LENGTHS[index]))) {
            throw new RangeError('CBP-NG 2025 TAGE historyLengths are fixed to the Seznec 28-bank author ordering.');
        }
    }

    predict(
        branch: BranchInfo,
        directionHistory: bigint,
        pathHistory = 0n,
        historyCursor = 0,
        foldedHistory?: CBP2025FoldedTAGEHistory,
    ): TageToken {
        const pcWord = (branch.pc >>> 2) >>> 0;
        const normalizedHistory = directionHistory & HISTORY_MASK;
        const normalizedPath = pathHistory & PHIST_MASK;
        const baseIndex = pcWord & ((1 << LOGB) - 1);
        const basePrediction = (this.bimodalPrediction[baseIndex] ?? 0) !== 0;
        const baseHyst = this.bimodalHysteresis[baseIndex >>> 1] ?? 1;
        const baseSignedCounter = basePrediction ? baseHyst : -1 - baseHyst;
        const baseConfidence = baseHyst;

        const bank1 = Number((BigInt(pcWord) ^ (BigInt(pcWord) >> 4n)
            ^ (normalizedPath & maskBigInt(HISTORY_LENGTHS[0]!))) % BigInt(NBANK));
        const indices = new Array<number>(NHIST).fill(0);
        const tags = new Array<number>(NHIST).fill(0);
        const physicalBaseIndices = new Array<number>(NHIST).fill(0);
        const physicalWay1Indices = new Array<number>(NHIST).fill(0);
        for (let bankIndex = 0; bankIndex < NHIST; bankIndex++) {
            const oneBasedBank = bankIndex + 1;
            const historyLength = HISTORY_LENGTHS[bankIndex]!;
            const pathLength = Math.min(historyLength, PHISTWIDTH);
            const foldedIndex = foldedHistory?.index[bankIndex]
                ?? cbp2025FoldedDirectionHistory(normalizedHistory, historyLength, 23);
            const foldedTag13 = foldedHistory?.tag13[bankIndex]
                ?? cbp2025FoldedDirectionHistory(normalizedHistory, historyLength, 13);
            const foldedTag14 = foldedHistory?.tag14[bankIndex]
                ?? cbp2025FoldedDirectionHistory(normalizedHistory, historyLength, 14);
            const pathFold = cbp2025PathFold(normalizedPath, pathLength, oneBasedBank);
            const localIndex = cbp2025TageIndexFromFolds(pcWord, oneBasedBank, foldedIndex, pathFold);
            const tag = cbp2025TageTagFromFolds(pcWord, foldedTag13, foldedTag14, pathFold);
            const physicalBank = (bank1 + oneBasedBank) % NBANK;
            const physicalBase = physicalBank * PHYSICAL_BANK_ENTRIES + (localIndex * ASSOC);
            const skewedWay1 = physicalBase ^ ((tag & 0xff) << LOGASSOC);
            physicalBaseIndices[bankIndex] = physicalBase;
            physicalWay1Indices[bankIndex] = skewedWay1 + 1;
            indices[bankIndex] = physicalBase;
            tags[bankIndex] = tag;
        }

        let provider = -1;
        let providerAssoc = 0;
        let providerCounter = 0;
        let alternateProvider = -1;
        let alternateAssoc = 0;
        let alternatePrediction = basePrediction;
        let alternateConfidence = baseConfidence;
        let providerConfidence = baseConfidence;
        let highConfidencePrediction = basePrediction;
        let highConfidenceValue = baseConfidence;
        let highConfidenceBank = -1;
        let highConfidenceAssoc = 0;

        // Longest matching logical table; way order is exactly way 0 then way 1.
        for (let bankIndex = NHIST - 1; bankIndex >= 0; bankIndex--) {
            for (let way = 0; way < ASSOC; way++) {
                const physicalIndex = way === 0
                    ? physicalBaseIndices[bankIndex]!
                    : physicalWay1Indices[bankIndex]!;
                const entry = this.physicalTaggedEntries[physicalIndex]!;
                if (entry.tag === tags[bankIndex]) {
                    provider = bankIndex;
                    providerAssoc = way;
                    providerCounter = entry.counter;
                    providerConfidence = Math.abs(2 * entry.counter + 1) >> 1;
                    break;
                }
            }
            if (provider >= 0) break;
        }

        if (provider >= 0) {
            for (let bankIndex = provider - 1; bankIndex >= 0; bankIndex--) {
                let found = false;
                for (let way = 0; way < ASSOC; way++) {
                    const physicalIndex = way === 0
                        ? physicalBaseIndices[bankIndex]!
                        : physicalWay1Indices[bankIndex]!;
                    const entry = this.physicalTaggedEntries[physicalIndex]!;
                    if (entry.tag === tags[bankIndex]) {
                        alternateProvider = bankIndex;
                        alternateAssoc = way;
                        alternatePrediction = entry.counter >= 0;
                        alternateConfidence = Math.abs(2 * entry.counter + 1) >> 1;
                        found = true;
                        break;
                    }
                }
                if (found) break;
            }

            const providerWeak = Math.abs(2 * providerCounter + 1) === 1;
            if (!providerWeak) {
                highConfidencePrediction = providerCounter >= 0;
                highConfidenceValue = providerConfidence;
                highConfidenceBank = provider;
                highConfidenceAssoc = providerAssoc;
            } else {
                for (let bankIndex = provider - 1; bankIndex >= 0; bankIndex--) {
                    let found = false;
                    for (let way = 0; way < ASSOC; way++) {
                        const physicalIndex = way === 0
                            ? physicalBaseIndices[bankIndex]!
                            : physicalWay1Indices[bankIndex]!;
                        const entry = this.physicalTaggedEntries[physicalIndex]!;
                        if (entry.tag === tags[bankIndex] && Math.abs(2 * entry.counter + 1) !== 1) {
                            highConfidencePrediction = entry.counter >= 0;
                            highConfidenceValue = Math.abs(2 * entry.counter + 1) >> 1;
                            highConfidenceBank = bankIndex;
                            highConfidenceAssoc = way;
                            found = true;
                            break;
                        }
                    }
                    if (found) break;
                }
            }
        }

        const longestMatchPrediction = provider >= 0 ? providerCounter >= 0 : basePrediction;
        const providerWeak = provider >= 0 && Math.abs(2 * providerCounter + 1) === 1;
        const token: TageToken = {
            baseIndex,
            // The CBP-SC adapter consumes bimodalConfidence explicitly; this
            // scalar is only retained for compatibility with the shared token.
            baseCounter: (Number(basePrediction) << 1) | baseHyst,
            indices,
            tags,
            provider,
            providerCounter,
            alternateProvider,
            alternate: alternatePrediction,
            prediction: longestMatchPrediction,
            score: provider >= 0 ? providerCounter : baseSignedCounter,
            providerPrediction: longestMatchPrediction,
            providerWeak,
            longestMatchPrediction,
            highConfidencePrediction,
            highConfidenceValue,
            tageConfidence: providerConfidence,
            alternateConfidence,
            bimodalConfidence: baseConfidence,
            bimodalPrediction: basePrediction,
            hitBank: provider + 1,
            alternateBank: alternateProvider + 1,
            activeBanks: Array.from({ length: NHIST }, (_, index) => index),
            tagWidths: Array<number>(NHIST).fill(TBITS),
            providerAssoc,
            alternateAssoc,
            highConfidenceBank,
            highConfidenceAssoc,
        } as TageToken;
        this.tokenContexts.set(token, {
            pcWord,
            pathHistory: normalizedPath,
            directionHistory: normalizedHistory,
            historyCursor: historyCursor | 0,
            physicalBaseIndices,
            physicalWay1Indices,
            providerAssoc,
            alternateAssoc,
            highConfidenceAssoc,
            highConfidenceBank,
        });
        return token;
    }

    update(
        token: TageToken,
        actual: boolean,
        partialCorrectorPrediction = token.prediction,
        completeCorrectorPrediction = token.prediction,
        activeHistory?: { readonly pathHistory: bigint; readonly historyCursor: number },
    ): void {
        const storedContext = this.tokenContexts.get(token);
        if (!storedContext) throw new Error('CBP-2025 TAGE update received a token not produced by this core instance.');
        const context: CBP2025TokenContext = activeHistory
            ? { ...storedContext, pathHistory: activeHistory.pathHistory & PHIST_MASK, historyCursor: activeHistory.historyCursor | 0 }
            : storedContext;
        const hitBank = token.hitBank ?? 0;
        const tagPrediction = token.longestMatchPrediction ?? token.prediction;
        let allocate = hitBank < NHIST && tagPrediction !== actual && partialCorrectorPrediction !== actual;

        if ((tagPrediction !== actual) || ((this.nextAuthorRandom(context, token.tags[3] ?? 0) & 31) < 4)) {
            this.countMiss11.value = saturatingSigned(this.countMiss11.value, tagPrediction !== actual, 8);
        }

        if (hitBank > 0 && (token.tageConfidence ?? 0) === 0) {
            const pcGroup = ((context.pcWord ^ (context.pcWord >>> 6)) & 63) * 8;
            for (let group = Math.floor(hitBank / 4); group <= 7; group++) {
                const correct = tagPrediction === actual;
                this.count50Pc[pcGroup + group] = saturatingSigned(this.count50Pc[pcGroup + group]!, correct, 7);
                this.count50[group] = saturatingSigned(this.count50[group]!, correct, 7);
                if (!(!correct || (this.nextAuthorRandom(context, token.tags[3] ?? 0) & 31) > 1)) {
                    // This intentionally mirrors the source's sparse update gate.
                } else {
                    this.count16To31Pc[pcGroup + group] = saturatingSigned(this.count16To31Pc[pcGroup + group]!, correct, 7);
                    this.count16To31[group] = saturatingSigned(this.count16To31[group]!, correct, 7);
                }
                if (!(!correct || (this.nextAuthorRandom(context, token.tags[3] ?? 0) & 31) > 3)) {
                    // Intentionally not updated for this sampled event.
                } else {
                    this.count8To15Pc[pcGroup + group] = saturatingSigned(this.count8To15Pc[pcGroup + group]!, correct, 7);
                    this.count8To15[group] = saturatingSigned(this.count8To15[group]!, correct, 7);
                }
            }
        }

        if ((token.tageConfidence ?? 0) < 2) {
            const confidence = token.tageConfidence ?? 0;
            const nextGroup = Math.floor((hitBank + 1) / 4);
            const pcGroup = ((context.pcWord ^ (context.pcWord >>> 6)) & 63) * 8;
            if (this.count50Pc[pcGroup + nextGroup]! < 0 && this.count50[nextGroup]! < 0) {
                // The author uses `ALLOC &= (MYRANDOM() & mask) == 0` here.
                // Compound bitwise assignment evaluates the random draw even
                // when ALLOC is already false; skipping it shifts every later
                // replacement decision in the deterministic random stream.
                const passesFilter = (this.nextAuthorRandom(context, token.tags[3] ?? 0)
                    & ((1 << (4 - confidence)) - 1)) === 0;
                allocate = allocate && passesFilter;
            } else if (this.count16To31Pc[pcGroup + nextGroup]! < 0 && this.count16To31[nextGroup]! < 0) {
                const passesFilter = (this.nextAuthorRandom(context, token.tags[3] ?? 0)
                    & ((1 << (2 - confidence)) - 1)) === 0;
                allocate = allocate && passesFilter;
            } else if (this.count8To15Pc[pcGroup + nextGroup]! < 0 && this.count8To15[nextGroup]! < 0) {
                const passesFilter = (this.nextAuthorRandom(context, token.tags[3] ?? 0)
                    & ((1 << (1 - confidence)) - 1)) === 0;
                allocate = allocate && passesFilter;
            }
        }

        if (allocate) this.allocateEntries(token, context, actual);

        // The source also trains alternate and HC providers when the longest
        // provider is weak and wrong, before its mandatory longest-provider update.
        if (hitBank > 0) {
            const providerIndex = hitBank - 1;
            const providerSlot = this.entryIndex(context, providerIndex, context.providerAssoc);
            const providerEntry = this.physicalTaggedEntries[providerSlot]!;
            if ((token.tageConfidence ?? 0) === 0 && tagPrediction !== actual) {
                const hcBank = token.highConfidenceBank ?? -1;
                if ((token.alternateBank ?? 0) !== (hcBank < 0 ? 0 : hcBank + 1)) {
                    if ((token.alternateBank ?? 0) > 0) {
                        const alternateSlot = this.entryIndex(context, token.alternateProvider!, context.alternateAssoc);
                        this.physicalTaggedEntries[alternateSlot]!.counter = saturatingSigned(
                            this.physicalTaggedEntries[alternateSlot]!.counter, actual, 3,
                        );
                    }
                }
                if ((token.highConfidenceBank ?? -1) >= 0) {
                    const highSlot = this.entryIndex(context, token.highConfidenceBank!, context.highConfidenceAssoc);
                    this.physicalTaggedEntries[highSlot]!.counter = saturatingSigned(
                        this.physicalTaggedEntries[highSlot]!.counter, actual, 3,
                    );
                } else {
                    this.updateBimodal(token.baseIndex, actual);
                }
            }
            providerEntry.counter = saturatingSigned(providerEntry.counter, actual, 3);

            if (tagPrediction !== token.alternate && tagPrediction === actual && providerEntry.useful < UMAX) {
                if (providerEntry.useful === 0) providerEntry.useful++;
                if (providerEntry.useful < UMAX) providerEntry.useful++;
            } else if (tagPrediction !== token.alternate && tagPrediction !== actual && providerEntry.useful > 0
                && completeCorrectorPrediction === actual) {
                providerEntry.useful--;
            }
        } else {
            this.updateBimodal(token.baseIndex, actual);
        }
    }

    private allocateEntries(token: TageToken, context: CBP2025TokenContext, actual: boolean): void {
        const hitBank = token.hitBank ?? 0;
        const confidence = token.tageConfidence ?? 0;
        let maxAllocations = confidence
            + Number(!(this.count50Pc[((context.pcWord ^ (context.pcWord >>> 6)) & 63) * 8 + Math.floor((hitBank + 1) / 4)]! < 0
                && this.count50[Math.floor((hitBank + 1) / 4)]! < 0))
            + Number(!(this.count16To31Pc[((context.pcWord ^ (context.pcWord >>> 6)) & 63) * 8 + Math.floor((hitBank + 1) / 4)]! < 0
                && this.count16To31[Math.floor((hitBank + 1) / 4)]! < 0))
            + Number(!(this.count8To15Pc[((context.pcWord ^ (context.pcWord >>> 6)) & 63) * 8 + Math.floor((hitBank + 1) / 4)]! < 0
                && this.count8To15[Math.floor((hitBank + 1) / 4)]! < 0));
        let bank = hitBank + 1;
        let penalty = 0;
        let allocated = 0;
        bank += Number((this.nextAuthorRandom(context, token.tags[3] ?? 0) & 1) === 0);
        bank += Number((this.nextAuthorRandom(context, token.tags[3] ?? 0) & 3) === 0);
        if (bank === hitBank) bank = hitBank + 1;

        let first = true;
        for (; bank <= NHIST; bank++) {
            let done = false;
            let way = this.nextAuthorRandom(context, token.tags[3] ?? 0) % ASSOC;
            for (let probe = 0; probe < ASSOC; probe++) {
                way = (way + 1) % ASSOC;
                const bankIndex = bank - 1;
                const mainIndex = this.entryIndex(context, bankIndex, way);
                const mainEntry = this.physicalTaggedEntries[mainIndex]!;
                let replacementIndex = mainIndex;
                let move = false;
                let replace = mainEntry.useful === 0;
                if (!replace) {
                    const skewBase = way === 0
                        ? context.physicalBaseIndices[bankIndex]!
                        : context.physicalBaseIndices[bankIndex]! ^ ((token.tags[bankIndex]! & 0xff) << LOGASSOC);
                    replacementIndex = (skewBase ^ ((mainEntry.tag & 0xff) << LOGASSOC)) + (way ^ 1);
                    replace = this.physicalTaggedEntries[replacementIndex]!.useful === 0;
                    move = true;
                }

                if (replace) {
                    // UWIDTH == 2 in the author build, so this gate is always open.
                    if (move) {
                        const source = { ...mainEntry };
                        Object.assign(this.physicalTaggedEntries[replacementIndex]!, source);
                    }
                    mainEntry.tag = token.tags[bankIndex]!;
                    mainEntry.useful = first ? 1 : 0;
                    mainEntry.counter = actual ? 0 : -1;
                    allocated++;
                    if (bank >= 3 || !first) maxAllocations--;
                    first = false;
                    bank += 2;
                    bank -= Number((this.nextAuthorRandom(context, token.tags[3] ?? 0) & 1) === 0);
                    bank += Number((this.nextAuthorRandom(context, token.tags[3] ?? 0) & 1) === 0);
                    bank += Number((this.nextAuthorRandom(context, token.tags[3] ?? 0) & 3) === 0);
                    done = true;
                    break;
                }
            }

            if (maxAllocations < 0) break;
            if (!done) {
                penalty++;
                for (let wayIndex = 0; wayIndex < ASSOC; wayIndex++) {
                    const mainIndex = this.entryIndex(context, bank - 1, wayIndex);
                    if ((this.nextAuthorRandom(context, token.tags[3] ?? 0) & 7) === 0
                        && Math.abs(2 * this.physicalTaggedEntries[mainIndex]!.counter + 1) === 1
                        && this.physicalTaggedEntries[mainIndex]!.useful === 1) {
                        this.physicalTaggedEntries[mainIndex]!.useful--;
                    }
                    const mainEntry = this.physicalTaggedEntries[mainIndex]!;
                    const skewBase = wayIndex === 0
                        ? context.physicalBaseIndices[bank - 1]!
                        : context.physicalBaseIndices[bank - 1]! ^ ((token.tags[bank - 1]! & 0xff) << LOGASSOC);
                    const replacementIndex = (skewBase ^ ((mainEntry.tag & 0xff) << LOGASSOC)) + (wayIndex ^ 1);
                    if ((this.nextAuthorRandom(context, token.tags[3] ?? 0) & 7) === 0
                        && Math.abs(2 * this.physicalTaggedEntries[replacementIndex]!.counter + 1) === 1
                        && this.physicalTaggedEntries[replacementIndex]!.useful === 1) {
                        this.physicalTaggedEntries[replacementIndex]!.useful--;
                    }
                }
            }
        }

        this.tickHigh = clamp(this.tickHigh + 2 * penalty - 3 * allocated, 0, BORNTICK);
        this.tick = Math.max(0, this.tick + penalty - (2 + 2 * Number(this.countMiss11.value >= 0)) * allocated);
        if (this.tick >= BORNTICK) {
            for (const entry of this.physicalTaggedEntries) {
                if (entry.useful > 0) entry.useful--;
            }
            this.tick = 0;
            this.tickHigh = 0;
        }
    }

    private entryIndex(context: CBP2025TokenContext, bankIndex: number, way: number): number {
        return way === 0
            ? context.physicalBaseIndices[bankIndex]!
            : context.physicalWay1Indices[bankIndex]!;
    }

    private updateBimodal(baseIndex: number, actual: boolean): void {
        const prediction = this.bimodalPrediction[baseIndex] ?? 0;
        const hysteresisIndex = baseIndex >>> 1;
        const hysteresis = this.bimodalHysteresis[hysteresisIndex] ?? 1;
        let counter = prediction !== 0 ? hysteresis : -1 - hysteresis;
        counter = saturatingSigned(counter, actual, 3);
        this.bimodalPrediction[baseIndex] = Number(counter >= 0);
        this.bimodalHysteresis[hysteresisIndex] = counter >= 0 ? counter : -counter - 1;
    }

    private nextAuthorRandom(context: CBP2025TokenContext, tag4: number): number {
        // `update()` passes a resolution-time context projected from the
        // prediction checkpoint plus the actual outcome. Thus these are the
        // source's active post-history_update PHIST/PTGHIST values, while tag4
        // remains GTAG[4] from the recomputed prediction-time lookup.
        this.seed = advanceCBP2025AuthorRandomSeed(
            this.seed, context.pathHistory, context.historyCursor, tag4,
        );
        return this.seed >>> 0;
    }

    reset(): void {
        this.bimodalPrediction.fill(0);
        this.bimodalHysteresis.fill(1);
        for (const entry of this.physicalTaggedEntries) {
            entry.tag = 0;
            entry.counter = 0;
            entry.useful = 0;
        }
        this.countMiss11.value = -64;
        this.count50Pc.fill(0); this.count16To31Pc.fill(0); this.count8To15Pc.fill(0);
        this.count50.fill(0); this.count16To31.fill(0); this.count8To15.fill(0);
        this.count50Pc[0] = 7; this.count16To31Pc[0] = 7; this.count8To15Pc[0] = 7;
        this.count50[0] = 7; this.count16To31[0] = 7; this.count8To15[0] = 7;
        this.tick = 0;
        this.tickHigh = 0;
        this.seed = 0;
    }

    /** Full mutable CBP-NG state for source-differential tests (not app API). */
    getReferenceState(): Readonly<Record<string, unknown>> {
        return {
            profile: 'CBP-NG-2025-Seznec-TAGE',
            bimodalPrediction: Array.from(this.bimodalPrediction),
            bimodalHysteresis: Array.from(this.bimodalHysteresis),
            taggedPool: this.physicalTaggedEntries.map((entry) => ({
                tag: entry.tag,
                counter: entry.counter,
                useful: entry.useful,
            })),
            countMiss11: this.countMiss11.value,
            count50Pc: Array.from(this.count50Pc),
            count16To31Pc: Array.from(this.count16To31Pc),
            count8To15Pc: Array.from(this.count8To15Pc),
            count50: Array.from(this.count50),
            count16To31: Array.from(this.count16To31),
            count8To15: Array.from(this.count8To15),
            tick: this.tick,
            tickHigh: this.tickHigh,
            seed: this.seed | 0,
        };
    }

    getDiagnostics(): Readonly<Record<string, unknown>> {
        return {
            profile: 'CBP-NG-2025-Seznec-TAGE',
            geometry: this.geometry,
            logicalTablesAliasPhysicalPool: true,
            logicalTableViews: this.tables.length,
            physicalArrays: new Set(this.tables).size,
            physicalTaggedEntries: this.physicalTaggedEntries.length,
            nonzeroTaggedEntries: this.physicalTaggedEntries.filter((entry) => entry.tag !== 0 || entry.counter !== 0 || entry.useful !== 0).length,
            bimodalPredictionEntries: this.bimodalPrediction.length,
            bimodalHysteresisEntries: this.bimodalHysteresis.length,
            tick: this.tick,
            tickHigh: this.tickHigh,
            countMiss11: this.countMiss11.value,
        };
    }
}
