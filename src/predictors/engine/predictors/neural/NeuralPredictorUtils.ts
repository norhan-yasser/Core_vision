/**
 * Neural Predictor Utilities
 *
 * Contains deterministic feature generation, bounded-weight updates and activation helpers shared by the neural and deep-learning predictors.
 */

export function sign(bit: boolean): number { return bit ? 1 : -1; }

export function clampWeight(value: number, maximum: number): number { return Math.max(-maximum, Math.min(maximum, value)); }

export function sigmoid(value: number): number { return 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, value)))); }

export function deterministicValues(length: number, seed: number, scale = 0.1): Float32Array {
    const values = new Float32Array(length);
    let state = seed >>> 0;
    for (let index = 0; index < length; index++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        values[index] = ((state / 0xffff_ffff) * 2 - 1) * scale;
    }
    return values;
}

export function historyFeatures(history: bigint, bits: number): Float32Array {
    const features = new Float32Array(bits);
    for (let index = 0; index < bits; index++) {
        features[index] = ((history >> BigInt(index)) & 1n) === 1n ? 1 : -1;
    }
    return features;
}

export function historySequence(history: bigint, bits: number): Float32Array {
    const sequence = new Float32Array(bits);
    for (let index = 0; index < bits; index++) {
        const sourceBit = bits - index - 1;
        sequence[index] = ((history >> BigInt(sourceBit)) & 1n) === 1n ? 1 : -1;
    }
    return sequence;
}
