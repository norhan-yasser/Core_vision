// registers.js — register name -> number map

import { AsmError } from './utils.js';

//* index in this array == register number
const NAMES = [
  'zero', 'at', 'v0', 'v1', 'a0', 'a1', 'a2', 'a3',
  't0', 't1', 't2', 't3', 't4', 't5', 't6', 't7',
  's0', 's1', 's2', 's3', 's4', 's5', 's6', 's7',
  't8', 't9', 'k0', 'k1', 'gp', 'sp', 'fp', 'ra',
];
//* turns array to object to let us get the register number directly
export const REGISTER_MAP = Object.freeze({
  ...Object.fromEntries(NAMES.map((n, i) => [n, i])),
  s8: 30, // alias of $fp
});

// Register number -> canonical name with "$" (used by the UI panels)
export function registerName(num) {
  return `$${NAMES[num]}`;
}


// "$t0" / "$8" / "$zero" -> number (0..31). Throws AsmError otherwise
export function parseRegister(token) {
  const t = String(token ?? '').trim();
  if (!t.startsWith('$')) {
    throw new AsmError(`Invalid register "${t}" (registers must start with $)`);
  }
  const body = t.slice(1);
  if (/^\d+$/.test(body)) {
    const n = parseInt(body, 10);
    if (n < 0 || n > 31) throw new AsmError(`Invalid register number ${t} (must be 0-31)`);
    return n;
  }
  const key = body.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(REGISTER_MAP, key)) return REGISTER_MAP[key];
  throw new AsmError(`Unknown register ${t}`);
}
