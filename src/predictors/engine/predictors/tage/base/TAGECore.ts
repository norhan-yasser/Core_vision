/**
 * TAGE Core
 *
 * Implements the shared tagged geometric-history tables, folded indexes and provider/alternate selection used by TAGE-based variants.
 */

import type { BranchInfo } from '../../../core/types/BranchInfo.js';
import { Indexing } from '../../../shared/indexing/Indexing.js';
import { foldHistory, hash32, pcWordAddress } from '../../../utils/BitUtils.js';
import { validateConfigNumber } from '../../../utils/Validation.js';

interface TaggedEntry { tag: number; counter: number; useful: number; valid: boolean; }

export interface TageToken {
    readonly baseIndex: number;
    readonly baseCounter: number;
    readonly indices: readonly number[];
    readonly tags: readonly number[];
    readonly provider: number;
    readonly providerCounter: number;
    readonly alternateProvider: number;
    readonly alternate: boolean;
    readonly prediction: boolean;
    readonly score: number;
    /** TAGE-SC-L weak-provider chooser snapshot; absent in generic TAGE variants. */
    readonly useAltIndex?: number;
    readonly providerPrediction?: boolean;
    readonly providerWeak?: boolean;
    /** Whether the alternate prediction has gem5's high-confidence state. */
    readonly alternateIsHighConfidence?: boolean;
    /** CBP-2025 SC input: prediction from the longest tagged match before any chooser. */
    readonly longestMatchPrediction?: boolean;
    /** CBP-2025 SC input: longest non-weak matching component, or bimodal fallback. */
    readonly highConfidencePrediction?: boolean;
    readonly highConfidenceValue?: number;
    readonly tageConfidence?: number;
    readonly alternateConfidence?: number;
    readonly bimodalConfidence?: number;
    readonly bimodalPrediction?: boolean;
    readonly hitBank?: number;
    readonly alternateBank?: number;
    readonly activeBanks?: readonly number[];
    readonly tagWidths?: readonly number[];
    /** CBP-2025 physical associativity metadata (zero-based way). */
    readonly providerAssoc?: number;
    readonly alternateAssoc?: number;
    readonly highConfidenceBank?: number;
    readonly highConfidenceAssoc?: number;
    /** Internal reference-differential diagnostics for CBP-2016 TAGE-SC-L. */
    readonly referenceIndexComponents?: Readonly<{ baseIndices: readonly number[]; offsets: readonly number[]; pathFolds: readonly number[]; previousIndexFolds: readonly number[]; indexFolds: readonly number[]; tagFold0: readonly number[]; tagFold1: readonly number[]; }>;
}

function cbpPathFold(pathHistory: bigint, originalLength: number, compressedLength: number, bank: number): number {
    // F() in gem5 TAGE_SC_L_TAGE::F. The reference uses addition in its
    // rotate-like mixing (not OR); the two can differ when shifted fields overlap.
    const history = pathHistory & ((1n << BigInt(originalLength)) - 1n);
    const mask = (1n << BigInt(compressedLength)) - 1n;
    const a1 = history & mask;
    let a2 = history >> BigInt(compressedLength);
    if (bank < compressedLength) {
        a2 = ((a2 << BigInt(bank)) & mask) + (a2 >> BigInt(compressedLength - bank));
    }
    let folded = a1 ^ a2;
    if (bank < compressedLength) {
        folded = ((folded << BigInt(bank)) & mask) + (folded >> BigInt(compressedLength - bank));
        return Number(folded & mask);
    }
    // The gem5 helper returns the full-width XOR when bank >= 7; it does not
    // truncate this path contribution to the table index width in that case.
    return Number(folded);
}

/** Replays the reference folded-history recurrence over the retained history window. */
function cbpFoldedHistory(history: bigint, retainedBits: number, originalLength: number, compressedLength: number): number {
    if (originalLength <= 0 || compressedLength <= 0) return 0;
    const mask = (1n << BigInt(compressedLength)) - 1n;
    const outPoint = originalLength % compressedLength;
    let folded = 0n;
    for (let offset = retainedBits - 1; offset >= 0; offset--) {
        const incoming = (history >> BigInt(offset)) & 1n;
        const expiredOffset = offset + originalLength;
        const expired = expiredOffset < retainedBits ? (history >> BigInt(expiredOffset)) & 1n : 0n;
        folded = (folded << 1n) ^ incoming;
        folded ^= expired << BigInt(outPoint);
        folded ^= folded >> BigInt(compressedLength);
        folded &= mask;
    }
    return Number(folded);
}

export class TageCore {
    readonly baseTableSize: number;
    readonly taggedTableSize: number;
    readonly historyLengths: number[];
    readonly tagBits: number;
    private readonly base: Int8Array;
    private readonly baseHysteresis: Uint8Array;
    /** Logical banks intentionally alias the two physical CBP-2016 8KB arrays. */
    private readonly banks: TaggedEntry[][];
    private readonly tagMask: number;
    private resolvedUpdates = 0;
    private readonly usefulnessAgingPeriod = 1024;
    private readonly tageScLProfile: boolean;
    private readonly activeReferenceBanks: number[];
    private readonly referenceNoSkip: boolean[];
    private readonly referenceTagWidths: number[];
    private readonly useAltOnNa = new Int8Array(16);
    private readonly foldedCache = new Map<string, number>();
    private lastFoldHistory: bigint | undefined;
    private lastPredictedOutcome = false;
    private readonly historyMask: bigint;
    private readonly foldedKeys: Array<{ key: string; historyLength: number; width: number }> = [];
    private readonly firstLongTagTable: number;
    private readonly shortTagsTageFactor: number;
    private readonly longTagsTageFactor: number;
    private readonly pathHistBits: number;
    private readonly logUResetPeriod: number;
    private readonly maxNumAlloc: number;
    private tageScLTickCounter: number;
    private randomState: number;
    private readonly initialRandomState: number;

    constructor(baseTableSize: number, historyBits: number, config: Readonly<Record<string, unknown>>) {
        this.tageScLProfile = config.tageScLProfile === true;
        const effectiveBaseSize = this.tageScLProfile ? 1 << 12 : baseTableSize;
        if (!Number.isInteger(effectiveBaseSize) || effectiveBaseSize < 2 || (effectiveBaseSize & (effectiveBaseSize - 1)) !== 0) {
            throw new RangeError('TAGE base table size must be a power of two >= 2.');
        }
        const effectiveHistoryBits = this.tageScLProfile ? 1000 : historyBits;
        if (!Number.isInteger(effectiveHistoryBits) || effectiveHistoryBits < 4 || effectiveHistoryBits > 8192) {
            throw new RangeError('TAGE historyBits must be between 4 and 8192.');
        }
        this.baseTableSize = effectiveBaseSize;
        this.taggedTableSize = this.tageScLProfile ? 128 : validateConfigNumber(config, 'taggedTableSize', 128, 8, 4096);
        if ((this.taggedTableSize & (this.taggedTableSize - 1)) !== 0) {
            throw new RangeError('taggedTableSize must be a power of two.');
        }
        const bankCount = this.tageScLProfile ? 30 : validateConfigNumber(config, 'taggedTables', 6, 2, 48);
        this.tagBits = this.tageScLProfile ? 12 : validateConfigNumber(config, 'tagBits', 8, 4, 16);
        this.tagMask = (1 << this.tagBits) - 1;
        this.historyMask = (1n << BigInt(effectiveHistoryBits)) - 1n;
        this.firstLongTagTable = this.tageScLProfile ? 11 : 0;
        this.shortTagsTageFactor = this.tageScLProfile ? 9 : 0;
        this.longTagsTageFactor = this.tageScLProfile ? 17 : 0;
        this.pathHistBits = this.tageScLProfile ? 27 : 0;
        this.logUResetPeriod = this.tageScLProfile ? 10 : 0;
        this.maxNumAlloc = this.tageScLProfile ? 2 : 1;
        this.tageScLTickCounter = this.tageScLProfile ? 1 << 9 : 0;
        const configuredSeed = config.randomSeed;
        this.randomState = (typeof configuredSeed === 'number' && Number.isInteger(configuredSeed)
            ? configuredSeed : 0x6d2b79f5) >>> 0;
        if (this.randomState === 0) this.randomState = 0x6d2b79f5;
        this.initialRandomState = this.randomState;

        const configuredHistoryLengths = config.historyLengths;
        if (this.tageScLProfile) {
            const referenceLengths = [4, 4, 6, 6, 9, 9, 13, 13, 19, 19, 29, 29, 43, 43, 63, 63, 94, 94, 139, 139, 206, 206, 306, 306, 454, 454, 674, 674, 1000, 1000];
            this.historyLengths = referenceLengths;
        } else if (configuredHistoryLengths !== undefined) {
            if (!Array.isArray(configuredHistoryLengths)
                || configuredHistoryLengths.length !== bankCount
                || configuredHistoryLengths.some((length) => typeof length !== 'number'
                    || !Number.isInteger(length) || length < 4 || length > effectiveHistoryBits)) {
                throw new RangeError('historyLengths must contain one integer between 4 and historyBits for every tagged table.');
            }
            this.historyLengths = [...configuredHistoryLengths] as number[];
        } else {
            this.historyLengths = Array.from(
                new Set(
                    Array.from(
                        { length: bankCount },
                        (_, bank) => Math.min(
                            effectiveHistoryBits,
                            Math.max(4, Math.round(4 * Math.pow(2, bank * 1.7))),
                        ),
                    ),
                ),
            );
        }

        this.base = new Int8Array(this.baseTableSize);
        this.base.fill(this.tageScLProfile ? 0 : 1);
        this.baseHysteresis = new Uint8Array(this.tageScLProfile ? this.baseTableSize >> 2 : 0);
        if (this.tageScLProfile) this.baseHysteresis.fill(1); // gem5 btableHysteresis initial value.

        const createEntries = (count: number, initiallyTagged: boolean): TaggedEntry[] =>
            Array.from({ length: count }, () => ({ tag: 0, counter: 0, useful: 0, valid: initiallyTagged }));
        if (this.tageScLProfile) {
            // gem5 buildTageTables(): nine short-tag ways and seventeen long-tag
            // ways are each one physical shared array, aliased by logical banks.
            const shortPhysical = createEntries(this.shortTagsTageFactor * this.taggedTableSize, true);
            const longPhysical = createEntries(this.longTagsTageFactor * this.taggedTableSize, true);
            this.banks = Array.from({ length: bankCount }, (_, index) =>
                index + 1 < this.firstLongTagTable ? shortPhysical : longPhysical);
        } else {
            this.banks = this.historyLengths.map(() => createEntries(this.taggedTableSize, false));
        }

        const noSkipConfig = config.noSkip;
        const referenceNoSkip = this.tageScLProfile
            ? [false, false, true, false, true, false, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, false, true, false, true, false, true, false, true, false, true]
            : [];
        this.referenceNoSkip = this.tageScLProfile && Array.isArray(noSkipConfig)
            && noSkipConfig.length === 31 && noSkipConfig.every((value) => typeof value === 'number' && (value === 0 || value === 1))
            ? (noSkipConfig as number[]).map((value) => value === 1)
            : referenceNoSkip;
        this.activeReferenceBanks = this.tageScLProfile
            ? this.referenceNoSkip.slice(1).flatMap((enabled, index) => enabled ? [index + 1] : [])
            : this.historyLengths.map((_, index) => index);
        this.referenceTagWidths = this.historyLengths.map((_, index) =>
            this.tageScLProfile ? (index + 1 >= this.firstLongTagTable ? 12 : 8) : this.tagBits);

        if (this.tageScLProfile) {
            for (let bankIndex = 0; bankIndex < this.banks.length; bankIndex++) {
                const historyLength = this.historyLengths[bankIndex]!;
                const pairIndex = Math.floor(bankIndex / 2);
                const indexFoldWidth = 17 + (2 * (pairIndex % 4));
                for (const width of new Set([indexFoldWidth, 13, 11])) {
                    const key = `${historyLength}:${width}`;
                    if (!this.foldedCache.has(key)) {
                        this.foldedCache.set(key, 0);
                        this.foldedKeys.push({ key, historyLength, width });
                    }
                }
            }
        }
    }

    predict(branch: BranchInfo, history: bigint, pathHistory = 0n): TageToken {
        if (this.tageScLProfile) return this.predictTageScL(branch, history, pathHistory);
        const baseIndex = Indexing.pc(branch.pc, this.baseTableSize);
        const baseCounter = this.base[baseIndex] ?? 1;
        const basePrediction = baseCounter >= 2;
        const indices: number[] = [];
        const tags: number[] = [];
        let provider = -1;
        let providerCounter = 0;
        let alternateProvider = -1;
        let alternate = basePrediction;
        const baseConfidence = Math.abs(2 * baseCounter - 3);
        let highConfidencePrediction = basePrediction;
        let highConfidenceValue = baseConfidence;
        for (let bank = 0; bank < this.banks.length; bank++) {
            const length = this.historyLengths[bank]!;
            const folded = foldHistory(history, length, Math.max(1, Math.log2(this.taggedTableSize)));
            const pc = pcWordAddress(branch.pc);
            const index = (pc ^ folded ^ (bank * 0x9e37)) & (this.taggedTableSize - 1);
            const historyFragment = history & ((1n << BigInt(length)) - 1n);
            const tag = hash32((pc ^ Number(historyFragment & 0xffff_ffffn)) >>> 0, 0x9e37 + bank) & this.tagMask;
            indices.push(index);
            tags.push(tag);
            const entry = this.banks[bank]![index]!;
            if (entry.valid && entry.tag === tag) {
                if (provider >= 0) {
                    alternate = providerCounter >= 0;
                    alternateProvider = provider;
                }
                provider = bank;
                providerCounter = entry.counter;
                if (Math.abs(2 * entry.counter + 1) !== 1) {
                    highConfidencePrediction = entry.counter >= 0;
                    highConfidenceValue = Math.abs(2 * entry.counter + 1) >> 1;
                }
            }
        }
        const prediction = provider >= 0 ? providerCounter >= 0 : basePrediction;
        const longestMatchPrediction = prediction;
        const providerConfidence = provider >= 0
            ? Math.abs(2 * providerCounter + 1) >> 1
            : baseConfidence;
        const alternateConfidence = alternateProvider >= 0
            ? Math.abs(2 * (this.banks[alternateProvider]![indices[alternateProvider]!]!.counter) + 1) >> 1
            : baseConfidence;
        const score = provider >= 0 ? providerCounter : baseCounter - 1.5;
        return {
            baseIndex,
            baseCounter,
            indices,
            tags,
            provider,
            providerCounter,
            alternateProvider,
            alternate,
            prediction,
            score,
            longestMatchPrediction,
            highConfidencePrediction: provider >= 0 && Math.abs(2 * providerCounter + 1) !== 1
                ? longestMatchPrediction : highConfidencePrediction,
            highConfidenceValue,
            tageConfidence: providerConfidence,
            alternateConfidence,
            bimodalConfidence: baseConfidence,
            hitBank: provider >= 0 ? provider + 1 : 0,
            alternateBank: alternateProvider >= 0 ? alternateProvider + 1 : 0,
        };
    }

    private predictTageScL(branch: BranchInfo, history: bigint, pathHistory: bigint): TageToken {
        this.prepareFoldedHistory(history);
        const pc = (branch.pc >>> 2) >>> 0;
        const baseIndex = (pc ^ (pc >>> 2)) & (this.baseTableSize - 1);
        const basePrediction = (this.base[baseIndex] ?? 0) !== 0;
        const baseHyst = this.baseHysteresis[baseIndex >>> 2] ?? 1;
        // This is Seznec/gem5's signed confidence projection of the shared
        // prediction+hysteresis pair, not a conventional 2-bit counter value.
        const baseConfidenceCounter = basePrediction ? baseHyst : -1 - baseHyst;
        const baseCombinedCounter = (Number(basePrediction) << 1) | baseHyst;
        const baseHighConfidence = baseCombinedCounter === 0 || baseCombinedCounter === 3;
        const baseConfidence = Math.abs(baseConfidenceCounter);

        const indices = Array.from({ length: this.banks.length }, () => 0);
        const tags = Array.from({ length: this.banks.length }, () => 0);
        const baseIndices = Array.from({ length: this.banks.length }, () => 0);
        const offsets = Array.from({ length: this.banks.length }, () => 0);
        const pathFolds = Array.from({ length: this.banks.length }, () => 0);
        const previousIndexFolds = Array.from({ length: this.banks.length }, () => 0);
        const indexFolds = Array.from({ length: this.banks.length }, () => 0);
        const tagFold0Values = Array.from({ length: this.banks.length }, () => 0);
        const tagFold1Values = Array.from({ length: this.banks.length }, () => 0);
        const indexBits = 7;
        const path32 = Number(pathHistory & 0xffff_ffffn) >>> 0;

        // The 8KB variant pairs adjacent logical tables. Each pair shares a
        // tag; its second index is XOR-skewed by the low seven tag bits.
        for (let bankIndex = 0; bankIndex < this.banks.length; bankIndex += 2) {
            const bank = bankIndex + 1; // reference uses one-based bank numbers.
            const historyLength = this.historyLengths[bankIndex]!;
            const tagWidth = this.referenceTagWidths[bankIndex]!;
            const indexFoldWidth = 17 + (2 * (Math.floor(bankIndex / 2) % 4));
            const indexFold = this.getFoldedHistory(historyLength, indexFoldWidth);
            const tagFold0 = this.getFoldedHistory(historyLength, 13);
            const tagFold1 = this.getFoldedHistory(historyLength, 11);
            indexFolds[bankIndex] = indexFold; indexFolds[bankIndex + 1] = indexFold;
            tagFold0Values[bankIndex] = tagFold0; tagFold0Values[bankIndex + 1] = tagFold0;
            tagFold1Values[bankIndex] = tagFold1; tagFold1Values[bankIndex + 1] = tagFold1;
            const pathFold = cbpPathFold(pathHistory, Math.min(historyLength, this.pathHistBits), indexBits, bank);
            pathFolds[bankIndex] = pathFold;
            if (bankIndex + 1 < this.banks.length) pathFolds[bankIndex + 1] = pathFold;
            const pcShift = Math.abs(indexBits - bank) + 1;
            const rawIndex = pc ^ (pc >>> pcShift) ^ indexFold ^ pathFold;
            const gindex = (rawIndex ^ (rawIndex >> indexBits) ^ (rawIndex >> (2 * indexBits))) & (this.taggedTableSize - 1);

            const previousIndexFold = bankIndex === 0
                ? 0
                : this.getFoldedHistory(
                    this.historyLengths[bankIndex - 1]!,
                    17 + (2 * (Math.floor((bankIndex - 1) / 2) % 4)),
                );
            // gem5 stores this intermediate in signed int and uses arithmetic shifts.
            previousIndexFolds[bankIndex] = previousIndexFold; previousIndexFolds[bankIndex + 1] = previousIndexFold;
            let tag = ((previousIndexFold << 2) ^ pc ^ (pc >>> 2) ^ indexFold) | 0;
            tag = ((tag >> 1) ^ ((tag & 1) << 10) ^ pathFold) | 0;
            tag = (tag ^ tagFold0 ^ (tagFold1 << 1)) | 0;
            tag = (tag ^ (tag >> tagWidth)) & ((1 << tagWidth) - 1);

            indices[bankIndex] = gindex;
            baseIndices[bankIndex] = gindex;
            tags[bankIndex] = tag;
            if (bankIndex + 1 < this.banks.length) {
                indices[bankIndex + 1] = gindex ^ (tag & (this.taggedTableSize - 1));
                baseIndices[bankIndex + 1] = indices[bankIndex + 1]!;
                tags[bankIndex + 1] = tag;
            }
        }

        // Global interleaving: logical tables share two physical arrays.
        // Only enabled logical tables consume a way number in the interleave.
        let longWay = (pc ^ (path32 & ((1 << Math.min(31, this.historyLengths[this.firstLongTagTable - 1]!)) - 1))) % this.longTagsTageFactor;
        for (let bank = this.firstLongTagTable; bank <= this.banks.length; bank++) {
            if (!this.referenceNoSkip[bank]) continue;
            offsets[bank - 1] = longWay << indexBits;
            indices[bank - 1] = indices[bank - 1]! + offsets[bank - 1]!;
            longWay = (longWay + 1) % this.longTagsTageFactor;
        }
        let shortWay = (pc ^ (path32 & ((1 << this.historyLengths[0]!) - 1))) % this.shortTagsTageFactor;
        for (let bank = 1; bank < this.firstLongTagTable; bank++) {
            if (!this.referenceNoSkip[bank]) continue;
            offsets[bank - 1] = shortWay << indexBits;
            indices[bank - 1] = indices[bank - 1]! + offsets[bank - 1]!;
            shortWay = (shortWay + 1) % this.shortTagsTageFactor;
        }

        let provider = -1;
        let alternateProvider = -1;
        let providerCounter = 0;
        let alternate = basePrediction;
        for (let bankIndex = this.banks.length - 1; bankIndex >= 0; bankIndex--) {
            if (!this.referenceNoSkip[bankIndex + 1]) continue;
            const entry = this.banks[bankIndex]![indices[bankIndex]!]!;
            // The author/gem5 arrays are zero-initialized and have no valid
            // bit: a zero tag can match during cold start, as in the source.
            if (entry.tag === tags[bankIndex]) {
                provider = bankIndex;
                providerCounter = entry.counter;
                break;
            }
        }
        if (provider >= 0) {
            for (let bankIndex = provider - 1; bankIndex >= 0; bankIndex--) {
                if (!this.referenceNoSkip[bankIndex + 1]) continue;
                const entry = this.banks[bankIndex]![indices[bankIndex]!]!;
                if (entry.tag === tags[bankIndex]) {
                    alternateProvider = bankIndex;
                    alternate = entry.counter >= 0;
                    break;
                }
            }
        }

        const longestMatchPrediction = provider >= 0 ? providerCounter >= 0 : basePrediction;
        const providerWeak = provider >= 0 && Math.abs(2 * providerCounter + 1) === 1;
        const providerConfidence = provider >= 0
            ? Math.abs(2 * providerCounter + 1) >> 1
            : baseConfidence;
        const alternateCounter = alternateProvider >= 0
            ? this.banks[alternateProvider]![indices[alternateProvider]!]!.counter
            : baseConfidenceCounter;
        const alternateConfidence = alternateProvider >= 0
            ? Math.abs(2 * alternateCounter + 1) >> 1
            : baseConfidence;
        const alternateIsHighConfidence = alternateProvider >= 0
            ? Math.abs(2 * alternateCounter + 1) > 1
            : baseHighConfidence;
        const hitBank = provider >= 0 ? provider + 1 : 0;
        // gem5 getUseAltIdx(): bank-group selector plus alternate confidence.
        // The modulo uses numUseAltOnNa - 1 (15), not the 16-counter array size.
        const useAltIndex = provider >= 0
            ? ((((Math.floor((hitBank - 1) / 8)) << 1) + Number(alternateIsHighConfidence)) % 15)
            : undefined;
        const useAlternateForNewProvider = providerWeak
            && useAltIndex !== undefined
            && (this.useAltOnNa[useAltIndex] ?? 0) >= 0;
        const selectedTagePrediction = providerWeak && useAlternateForNewProvider
            ? alternate
            : longestMatchPrediction;

        // HCpred is the first non-weak matching component below the provider;
        // if no such table exists, it falls back to the bimodal predictor.
        let highConfidencePrediction = basePrediction;
        let highConfidenceValue = baseConfidence;
        if (provider >= 0 && !providerWeak) {
            highConfidencePrediction = longestMatchPrediction;
            highConfidenceValue = providerConfidence;
        } else if (provider >= 0) {
            for (let bankIndex = provider - 1; bankIndex >= 0; bankIndex--) {
                if (!this.referenceNoSkip[bankIndex + 1]) continue;
                const entry = this.banks[bankIndex]![indices[bankIndex]!]!;
                if (entry.tag === tags[bankIndex] && Math.abs(2 * entry.counter + 1) !== 1) {
                    highConfidencePrediction = entry.counter >= 0;
                    highConfidenceValue = Math.abs(2 * entry.counter + 1) >> 1;
                    break;
                }
            }
        }

        return {
            baseIndex,
            baseCounter: baseCombinedCounter,
            indices,
            tags,
            provider,
            providerCounter,
            alternateProvider,
            alternate,
            // TAGE-SC-L still applies USE_ALT_ON_NA before loop/SC overrides.
            prediction: selectedTagePrediction,
            score: provider >= 0 ? (selectedTagePrediction ? Math.max(1, providerCounter) : Math.min(-1, providerCounter)) : (basePrediction ? 1 : -1),
            providerPrediction: longestMatchPrediction,
            providerWeak,
            ...(useAltIndex === undefined ? {} : { useAltIndex }),
            alternateIsHighConfidence,
            longestMatchPrediction,
            highConfidencePrediction,
            highConfidenceValue,
            tageConfidence: providerConfidence,
            alternateConfidence,
            bimodalConfidence: baseConfidence,
            hitBank,
            alternateBank: alternateProvider >= 0 ? alternateProvider + 1 : 0,
            activeBanks: this.activeReferenceBanks.map((bank) => bank - 1),
            tagWidths: this.referenceTagWidths,
            referenceIndexComponents: { baseIndices, offsets, pathFolds, previousIndexFolds, indexFolds, tagFold0: tagFold0Values, tagFold1: tagFold1Values },
        };
    }

    /**
     * Advance the CBP-2016 folded histories using the exact ordered bits that
     * TAGE_SC_L_TAGE::updateGHist inserted. This avoids inferring whether one,
     * two or three bits were appended from the rolling history contents.
     */
    advanceTageScLHistory(
        historyBefore: bigint,
        insertedBits: readonly number[],
        historyAfter: bigint,
    ): void {
        if (!this.tageScLProfile) return;
        if (insertedBits.length < 1 || insertedBits.length > 3
            || insertedBits.some((bit) => bit !== 0 && bit !== 1)) {
            throw new RangeError('TAGE-SC-L history updates require one to three ordered direction bits.');
        }
        const before = historyBefore & this.historyMask;
        if (this.lastFoldHistory !== before) {
            this.rebuildTageScLFoldedHistory(before);
        }
        let intermediate = before;
        for (const incoming of insertedBits) {
            intermediate = ((intermediate << 1n) | BigInt(incoming)) & this.historyMask;
            for (const item of this.foldedKeys) {
                const mask = (1n << BigInt(item.width)) - 1n;
                const outPoint = item.historyLength % item.width;
                const expired = (intermediate >> BigInt(item.historyLength)) & 1n;
                let folded = BigInt(this.foldedCache.get(item.key) ?? 0);
                folded = (folded << 1n) ^ BigInt(incoming);
                folded ^= expired << BigInt(outPoint);
                folded ^= folded >> BigInt(item.width);
                this.foldedCache.set(item.key, Number(folded & mask));
            }
        }
        const expected = historyAfter & this.historyMask;
        if (intermediate !== expected) {
            throw new Error('TAGE-SC-L history bits do not produce the supplied post-update history.');
        }
        this.lastFoldHistory = expected;
    }

    /** Rebuild folded registers after a speculative history rollback. */
    rebuildTageScLFoldedHistory(history: bigint): void {
        if (!this.tageScLProfile) return;
        const current = history & this.historyMask;
        const retainedBits = Number(this.historyMask.toString(2).length);
        for (const item of this.foldedKeys) {
            this.foldedCache.set(item.key,
                cbpFoldedHistory(current, retainedBits, item.historyLength, item.width));
        }
        this.lastFoldHistory = current;
    }

    /** Called after the full ensemble has selected its speculative direction. */
    notePrediction(predictedTaken: boolean): void {
        if (this.tageScLProfile) this.lastPredictedOutcome = predictedTaken;
    }

    private prepareFoldedHistory(history: bigint): void {
        const current = history & this.historyMask;
        const retainedBits = Number(this.historyMask.toString(2).length);
        if (this.lastFoldHistory === undefined) {
            if (current !== 0n) {
                for (const item of this.foldedKeys) {
                    this.foldedCache.set(item.key, cbpFoldedHistory(current, retainedBits, item.historyLength, item.width));
                }
            }
            this.lastFoldHistory = current;
            return;
        }
        if (current === this.lastFoldHistory) return;

        // TAGE-SC-L adds two direction bits for direct control flow and three
        // for indirect control flow. Recover the number and order of inserted
        // bits from the rolling history window, then advance every folded
        // register one bit at a time exactly as TAGEBase::updateGHist does.
        let inserted = 0;
        let insertedBits = 0n;
        for (let count = 1; count <= 3; count++) {
            const lowMask = (1n << BigInt(count)) - 1n;
            const candidate = ((this.lastFoldHistory << BigInt(count)) | (current & lowMask)) & this.historyMask;
            if (candidate === current) {
                inserted = count;
                insertedBits = current & lowMask;
                break;
            }
        }
        if (inserted > 0) {
            let intermediate = this.lastFoldHistory;
            for (let bitIndex = inserted - 1; bitIndex >= 0; bitIndex--) {
                const incoming = (insertedBits >> BigInt(bitIndex)) & 1n;
                intermediate = ((intermediate << 1n) | incoming) & this.historyMask;
                for (const item of this.foldedKeys) {
                    const mask = (1n << BigInt(item.width)) - 1n;
                    const outPoint = item.historyLength % item.width;
                    const expired = (intermediate >> BigInt(item.historyLength)) & 1n;
                    let folded = BigInt(this.foldedCache.get(item.key) ?? 0);
                    folded = (folded << 1n) ^ incoming;
                    folded ^= expired << BigInt(outPoint);
                    folded ^= folded >> BigInt(item.width);
                    this.foldedCache.set(item.key, Number(folded & mask));
                }
            }
        } else {
            // Recovery or a history reinitialization can replace more than
            // three bits. Rebuild the folded state from the supplied snapshot.
            for (const item of this.foldedKeys) {
                this.foldedCache.set(item.key, cbpFoldedHistory(current, retainedBits, item.historyLength, item.width));
            }
        }
        this.lastFoldHistory = current;
    }

    private getFoldedHistory(historyLength: number, width: number): number {
        return this.foldedCache.get(`${historyLength}:${width}`) ?? 0;
    }

    update(token: TageToken, actual: boolean, finalPrediction = token.prediction): void {
        if (this.tageScLProfile) {
            this.updateTageScL(token, actual, finalPrediction);
            return;
        }
        const direction = actual ? 1 : -1;
        this.base[token.baseIndex] = Math.max(0, Math.min(3, (this.base[token.baseIndex] ?? 1) + direction));
        if (token.provider >= 0) {
            const index = token.indices[token.provider]!;
            const entry = this.banks[token.provider]![index]!;
            entry.counter = Math.max(-4, Math.min(3, entry.counter + direction));
            if (token.prediction !== token.alternate) {
                if (token.prediction === actual && token.alternate !== actual) entry.useful = Math.min(3, entry.useful + 1);
                else if (token.prediction !== actual && token.alternate === actual) entry.useful = Math.max(0, entry.useful - 1);
            }
        }
        if (token.prediction !== actual) {
            for (let bank = token.provider + 1; bank < this.banks.length; bank++) {
                const index = token.indices[bank]!;
                const entry = this.banks[bank]![index]!;
                if (!entry.valid || entry.useful === 0) {
                    this.banks[bank]![index] = { tag: token.tags[bank]!, counter: actual ? 0 : -1, useful: 0, valid: true };
                    break;
                }
            }
        }
        this.resolvedUpdates++;
        if (this.resolvedUpdates % this.usefulnessAgingPeriod === 0) {
            for (const bank of this.banks) {
                for (const entry of bank) if (entry.valid) entry.useful = Math.floor(entry.useful / 2);
            }
        }
        // Base table is a conventional 2-bit bimodal counter table.
    }

    private updateTageScL(token: TageToken, actual: boolean, finalPrediction: boolean): void {
        // TAGE_SC_L::update draws nrand for every resolved conditional branch.
        // The 8KB override ignores the value, but the draw still advances the
        // shared TAGE random stream before adjustAlloc/calcDep/allocation.
        this.nextRandom();
        const saturatingTagCounter = (counter: number, taken: boolean): number =>
            Math.max(-4, Math.min(3, counter + (taken ? 1 : -1)));
        const baseUpdate = (): void => {
            const currentPrediction = this.base[token.baseIndex] ?? 0;
            const hystIndex = token.baseIndex >>> 2;
            const currentHyst = this.baseHysteresis[hystIndex] ?? 1;
            let combined = (currentPrediction << 1) | currentHyst;
            if (actual) combined = Math.min(3, combined + 1);
            else combined = Math.max(0, combined - 1);
            this.base[token.baseIndex] = combined >>> 1;
            this.baseHysteresis[hystIndex] = combined & 1;
        };

        const longestPrediction = token.longestMatchPrediction ?? token.prediction;
        if (token.provider >= 0) {
            const providerIndex = token.provider;
            const providerEntry = this.banks[providerIndex]![token.indices[providerIndex]!]!;
            const providerWasWeak = Math.abs(2 * providerEntry.counter + 1) === 1;

            // USE_ALT_ON_NA is updated only for pseudo-new (weak) providers
            // when the longest match and alternate disagree.
            if (providerWasWeak) {
                if (longestPrediction === actual) {
                    // As in TAGEBase::condBranchUpdate, no allocation is needed
                    // when the longest-match component was already correct.
                }
                if (longestPrediction !== token.alternate && token.useAltIndex !== undefined) {
                    const chooser = this.useAltOnNa[token.useAltIndex] ?? 0;
                    const minimum = -(1 << 4);
                    const maximum = (1 << 4) - 1;
                    this.useAltOnNa[token.useAltIndex] = Math.max(minimum, Math.min(maximum,
                        chooser + (token.alternate === actual ? 1 : -1)));
                }
                if (longestPrediction !== actual) {
                    if (token.alternateProvider >= 0) {
                        const alternateEntry = this.banks[token.alternateProvider]![token.indices[token.alternateProvider]!]!;
                        if (Math.abs(2 * alternateEntry.counter + 1) === 1) alternateEntry.useful = 0;
                        alternateEntry.counter = saturatingTagCounter(alternateEntry.counter, actual);
                        if (Math.abs(2 * alternateEntry.counter + 1) === 1) alternateEntry.useful = 0;
                    } else {
                        baseUpdate();
                    }
                }
            }

            if (providerWasWeak) providerEntry.useful = 0;
            providerEntry.counter = saturatingTagCounter(providerEntry.counter, actual);
            if (Math.abs(2 * providerEntry.counter + 1) === 1) providerEntry.useful = 0;

            if (token.alternate === actual && token.alternateProvider >= 0) {
                const alternateEntry = this.banks[token.alternateProvider]![token.indices[token.alternateProvider]!]!;
                if (Math.abs(2 * alternateEntry.counter + 1) === 7
                    && providerEntry.useful === 1 && longestPrediction === actual) {
                    providerEntry.useful = 0;
                }
            }

            if (longestPrediction !== token.alternate
                && longestPrediction === actual
                && providerEntry.useful < 3) {
                providerEntry.useful++;
            }
        } else {
            baseUpdate();
        }

        // TAGE_SC_L_TAGE::adjustAlloc() uses the final loop/SC direction to
        // avoid allocating when the complete predictor was right, except for
        // a 1/32 exploration event. The core TAGE direction remains the
        // longest-match prediction in SC mode.
        let allocate = token.prediction !== actual && (token.hitBank ?? 0) < this.banks.length;
        if (token.providerWeak && longestPrediction === actual) allocate = false;
        // adjustAlloc() performs the random draw whenever the final ensemble
        // prediction is correct, even when allocation was already disabled.
        if (finalPrediction === actual && (this.nextRandom() & 31) !== 0) allocate = false;

        if (allocate) {
            const randomA = this.nextRandom();
            const a = (randomA & 127) < 32 ? 2 : 1;
            let tablePair = ((((token.hitBank ?? 0) - 1 + (2 * a)) & 0xffe) ^ (this.nextRandom() & 1));
            let penalty = 0;
            let truePenalty = 0;
            let numAllocated = 0;
            let maxAllocReached = false;

            for (; tablePair < this.banks.length; tablePair += 2) {
                for (let way = 0; way < 2; way++) {
                    const oneBasedBank = ((way === 0 ? tablePair : (tablePair ^ 1)) + 1);
                    if (oneBasedBank > this.banks.length) break;
                    if (!this.referenceNoSkip[oneBasedBank]) break;

                    const bankIndex = oneBasedBank - 1;
                    const entry = this.banks[bankIndex]![token.indices[bankIndex]!]!;
                    if (entry.useful === 0) {
                        entry.tag = token.tags[bankIndex]!;
                        entry.counter = actual ? 0 : -1;
                        entry.useful = (this.nextRandom() & 31) === 0 ? 1 : 0;
                        numAllocated++;
                        if (numAllocated >= this.maxNumAlloc) {
                            maxAllocReached = true;
                            break;
                        }
                        tablePair += 2; // Mirrors the source's extra pair skip after an allocation.
                    } else {
                        if (entry.useful === 1 && Math.abs(2 * entry.counter + 1) === 1) {
                            // gem5 increments truePen only in the else branch
                            // of the usefulness/weak-counter predicate.
                            if ((this.nextRandom() & 7) === 0) entry.useful = 0;
                        } else {
                            truePenalty++;
                        }
                        penalty++;
                    }
                }
                if (maxAllocReached) break;
            }

            this.tageScLTickCounter += truePenalty + penalty - 5 * numAllocated;
            this.tageScLTickCounter = Math.max(0, Math.min(1 << this.logUResetPeriod, this.tageScLTickCounter));
            if (this.tageScLTickCounter >= (1 << this.logUResetPeriod)) {
                const physicalTables = [...new Set(this.banks)];
                for (const table of physicalTables) {
                    for (const entry of table) entry.useful = Math.max(0, entry.useful - 1);
                }
                this.tageScLTickCounter = 0;
            }
        }

        this.resolvedUpdates++;
    }

    private nextRandom(): number {
        // Deterministic xorshift32 is used so tests and traces are reproducible.
        // gem5's simulator uses its RNG stream; therefore allocations are not
        // claimed bit-identical unless the same random stream is supplied.
        let value = this.randomState >>> 0;
        value ^= value << 13;
        value ^= value >>> 17;
        value ^= value << 5;
        this.randomState = value >>> 0;
        return this.randomState;
    }

    reset(): void {
        this.base.fill(this.tageScLProfile ? 0 : 1);
        this.baseHysteresis.fill(1);
        this.resolvedUpdates = 0;
        this.useAltOnNa.fill(0);
        this.lastFoldHistory = undefined;
        this.lastPredictedOutcome = false;
        this.tageScLTickCounter = this.tageScLProfile ? 1 << 9 : 0;
        this.randomState = this.initialRandomState;
        for (let index = 0; index < this.foldedKeys.length; index++) {
            const item = this.foldedKeys[index]!;
            this.foldedCache.set(item.key, 0);
        }
        for (const bank of new Set(this.banks)) {
            for (const entry of bank) Object.assign(entry, {
                tag: 0, counter: 0, useful: 0, valid: this.tageScLProfile,
            });
        }
    }

    /** Complete mutable state for source-differential tests (not part of the app API). */
    getReferenceState(): Readonly<Record<string, unknown>> {
        const physicalTables = [...new Set(this.banks)];
        return {
            basePrediction: Array.from(this.base),
            baseHysteresis: Array.from(this.baseHysteresis),
            physicalTables: physicalTables.map((table) => table.map((entry) => ({
                tag: entry.tag,
                counter: entry.counter,
                useful: entry.useful,
            }))),
            useAltOnNa: Array.from(this.useAltOnNa),
            tCounter: this.tageScLTickCounter,
            randomState: this.randomState >>> 0,
            lastFoldHistory: this.lastFoldHistory?.toString() ?? null,
            folded: this.foldedKeys.map((item) => ({
                key: item.key,
                value: this.foldedCache.get(item.key) ?? 0,
            })),
        };
    }

    getDiagnostics(): Readonly<Record<string, unknown>> {
        const physicalTables = [...new Set(this.banks)];
        return {
            profile: this.tageScLProfile ? 'tage-sc-l-cbp2016-8kb-profile' : 'generic-tage',
            baseTableEntries: this.baseTableSize,
            basePredictionBits: this.base.length,
            baseSharedHysteresisEntries: this.baseHysteresis.length,
            taggedTables: this.banks.length,
            taggedEntriesPerLogicalBank: this.taggedTableSize,
            physicalTaggedArrays: physicalTables.length,
            physicalTaggedEntries: physicalTables.reduce((sum, table) => sum + table.length, 0),
            shortTaggedEntries: this.tageScLProfile ? this.shortTagsTageFactor * this.taggedTableSize : undefined,
            longTaggedEntries: this.tageScLProfile ? this.longTagsTageFactor * this.taggedTableSize : undefined,
            activeLogicalBanks: this.activeReferenceBanks.length,
            activeBankIndices: this.tageScLProfile ? this.activeReferenceBanks : this.activeReferenceBanks,
            noSkip: this.tageScLProfile ? this.referenceNoSkip.slice(1) : undefined,
            historyLengths: [...this.historyLengths],
            tagWidths: [...this.referenceTagWidths],
            validTaggedEntries: physicalTables.reduce((sum, bank) => sum + bank.filter((entry) => entry.valid).length, 0),
            usefulnessBits: this.tageScLProfile ? 2 : 2,
            useAltOnNaCounters: this.tageScLProfile ? Array.from(this.useAltOnNa) : undefined,
            uResetTick: this.tageScLProfile ? this.tageScLTickCounter : undefined,
        };
    }
}
