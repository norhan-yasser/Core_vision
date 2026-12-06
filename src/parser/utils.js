// utils.js — shared helpers for the assembler (errors, number parsing, constants)

export const TEXT_BASE = 0x00400000; // first instruction address (same as MARS)
export const DATA_BASE = 0x10010000; // first .data address (same as MARS)

/** Any error caused by the user's assembly code. assemble() collects these instead of crashing. */
export class AsmError extends Error {}

/*
  Parses decimal ("10", "-5") or hex ("0x1F", "-0x10") into a Number.
  Returns NaN if the text is not a valid integer literal.
 */
//* reading the numbers entered by the user
export function parseImmediate(text) {
  if (typeof text !== 'string') return NaN;  //if input not string
  const t = text.trim(); // remove spaces 
  if (/^[-+]?0x[0-9a-f]+$/i.test(t)) {  // regular expression to make sure number is hex
    const neg = t.startsWith('-');
    const v = parseInt(t.replace(/^[-+]/, ''), 16);  // from hex to decimal
    return neg ? -v : v;
  }
  if (/^[-+]?\d+$/.test(t)) return parseInt(t, 10);  // try if the number already dicimal
  return NaN;
}

// Looks a label up in the symbol table or throws a friendly error
//* to get the label adderes
export function resolveLabel(name, symbols) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new AsmError(`Invalid label name "${name}"`);
  }
  if (!Object.prototype.hasOwnProperty.call(symbols, name)) {
    throw new AsmError(`Undefined label "${name}"`);
  }
  return symbols[name];
}
