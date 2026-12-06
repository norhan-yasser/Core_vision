/**
 * MIPS Word-Addressable Data Memory
 *
 * Implements 32-bit word memory using a sparse Map keyed by unsigned 32-bit address:
 * - 4-byte word alignment validation (throws RUNTIME_ERROR on unaligned access)
 * - Initial .data segment loading
 * - Missing addresses default to 0
 * - lastAccess tracking for UI Memory Panel read/write highlighting
 * - Hex-keyed snapshot sorted by address (matching CoreVision pipeline & API tests)
 */

const formatHexAddr = (addr) => "0x" + (addr >>> 0).toString(16).padStart(8, "0");

export class Memory {
  /**
   * @param {Array<{ address: number, value: number }> | Record<string, number>} [data=[]]
   */
  constructor(data = []) {
    this.words = new Map();
    this.lastAccess = null;
    this.loadInitialData(data);
  }

  /**
   * Validate that an address is a 4-byte aligned integer.
   */
  checkAlignment(addr) {
    if (typeof addr !== "number" || !Number.isFinite(addr) || !Number.isInteger(addr)) {
      throw new Error(`RUNTIME_ERROR: invalid memory address ${addr}`);
    }
    if ((addr >>> 0) % 4 !== 0) {
      throw new Error(`RUNTIME_ERROR: unaligned address 0x${(addr >>> 0).toString(16)}`);
    }
  }

  /**
   * Load initial .data words into memory without mutating lastAccess.
   */
  loadInitialData(data = []) {
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (!entry) continue;
        const addr = Number(entry.address);
        this.checkAlignment(addr);
        this.words.set(addr >>> 0, entry.value | 0);
      }
      return;
    }

    if (data && typeof data === "object") {
      for (const [rawAddr, val] of Object.entries(data)) {
        const addr = Number(rawAddr);
        this.checkAlignment(addr);
        this.words.set(addr >>> 0, val | 0);
      }
    }
  }

  /**
   * Read a 32-bit signed word from aligned address. Unwritten addresses return 0.
   */
  loadWord(addr) {
    this.checkAlignment(addr);
    const key = addr >>> 0;
    const value = this.words.get(key) ?? 0;
    this.lastAccess = { type: "read", address: key, value };
    return value;
  }

  /**
   * Store a 32-bit signed word at aligned address.
   */
  storeWord(addr, value) {
    this.checkAlignment(addr);
    const key = addr >>> 0;
    const word = value | 0;
    this.words.set(key, word);
    this.lastAccess = { type: "write", address: key, value: word };
  }

  /**
   * Clear lastAccess before starting a new cycle/step.
   */
  clearLastAccess() {
    this.lastAccess = null;
  }

  /**
   * Return sorted hex-address-to-word-value map (e.g. { "0x10010000": 21 }).
   */
  snapshot() {
    const out = {};
    const entries = [...this.words.entries()].sort((a, b) => a[0] - b[0]);
    for (const [addr, val] of entries) {
      out[formatHexAddr(addr)] = val;
    }
    return out;
  }
}
