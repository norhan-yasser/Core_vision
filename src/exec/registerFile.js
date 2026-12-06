/**
 * MIPS 32-Register File
 *
 * Implements the 32 general-purpose 32-bit signed MIPS registers with:
 * - Hardwired $zero protection (register 0 always reads 0; writes are ignored)
 * - Automatic 32-bit signed wrap-around via Int32Array
 * - Changed-register tracking per cycle / step
 * - Snapshot generation matching CoreVision pipeline & API contracts
 */

export const REG_NAMES = Object.freeze([
  "$zero", "$at", "$v0", "$v1", "$a0", "$a1", "$a2", "$a3",
  "$t0", "$t1", "$t2", "$t3", "$t4", "$t5", "$t6", "$t7",
  "$s0", "$s1", "$s2", "$s3", "$s4", "$s5", "$s6", "$s7",
  "$t8", "$t9", "$k0", "$k1", "$gp", "$sp", "$fp", "$ra",
]);

export const REG_NAME_TO_NUM = Object.freeze(
  Object.fromEntries(REG_NAMES.map((name, index) => [name, index]))
);

export const MARS_DEFAULT_GP = 0x10008000;
export const MARS_DEFAULT_SP = 0x7fffeffc;

function resolveRegIndex(reg) {
  if (typeof reg === "number") {
    if (!Number.isInteger(reg) || reg < 0 || reg > 31) {
      throw new RangeError(`RUNTIME_ERROR: invalid register number ${reg} (expected 0..31)`);
    }
    return reg;
  }
  if (typeof reg === "string") {
    const trimmed = reg.trim();
    if (trimmed in REG_NAME_TO_NUM) return REG_NAME_TO_NUM[trimmed];
    if (trimmed === "$0") return 0;
    const match = /^\$(\d+)$/.exec(trimmed);
    if (match) {
      const idx = Number(match[1]);
      if (idx >= 0 && idx <= 31) return idx;
    }
  }
  throw new RangeError(`RUNTIME_ERROR: unknown register "${reg}"`);
}

export class RegisterFile {
  /**
   * @param {object} [options]
   * @param {Record<string|number, number>} [options.initialRegisters] Initial register overrides
   * @param {boolean} [options.marsDefaults=false] Initialize $gp/$sp to MARS defaults
   */
  constructor(options = {}) {
    this.r = new Int32Array(32);
    this._changed = new Set();
    this.reset(options);
  }

  reset(options = {}) {
    this.r.fill(0);
    this._changed.clear();

    if (options.marsDefaults) {
      this.r[28] = MARS_DEFAULT_GP | 0; // $gp
      this.r[29] = MARS_DEFAULT_SP | 0; // $sp
    }

    if (options.initialRegisters && typeof options.initialRegisters === "object") {
      for (const [regKey, val] of Object.entries(options.initialRegisters)) {
        const numericKey = /^\d+$/.test(regKey) ? Number(regKey) : regKey;
        const idx = resolveRegIndex(numericKey);
        if (idx !== 0) {
          this.r[idx] = val | 0;
        }
      }
    }
  }

  /**
   * Read 32-bit signed value from register n (0..31 or register name).
   */
  read(n) {
    const idx = resolveRegIndex(n);
    return idx === 0 ? 0 : this.r[idx];
  }

  /**
   * Write 32-bit signed value to register n.
   * Writing to $zero (0) is silently ignored.
   */
  write(n, value) {
    const idx = resolveRegIndex(n);
    if (idx === 0) return;
    this.r[idx] = value | 0;
    this._changed.add(REG_NAMES[idx]);
  }

  /**
   * Return array of register names written since last clearChanges().
   */
  changed() {
    return [...this._changed];
  }

  /**
   * Clear tracked register changes (call at start of a new cycle/step).
   */
  clearChanges() {
    this._changed.clear();
  }

  /**
   * Return a plain object mapping all 32 register names ("$zero".."$ra") to 32-bit signed integers.
   */
  snapshot() {
    const out = {};
    for (let i = 0; i < 32; i++) {
      out[REG_NAMES[i]] = this.r[i];
    }
    return out;
  }
}
