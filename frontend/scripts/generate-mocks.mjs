#!/usr/bin/env node
/**
 * DEV TOOL ONLY — generates the JSON files in src/mocks/.
 *
 * The app never imports this file. It is a small reference model that produces
 * mock API responses in the exact contract shapes (frontend prompt §9 and
 * docs/pipeline-contracts.md) so the UI can be built before the real backend
 * and simulation engine exist.
 *
 * Canonical source of truth: scripts/fixtures/snapshots.json is real pipeline
 * output from the pipeline team (nested loop, 2-bit, cycles 1–9). This script
 * re-simulates that program, ASSERTS that its cycles 1–9 match the fixture,
 * and then copies the fixture's cycles verbatim into src/mocks/pipeline.json.
 *
 * Usage:  node scripts/generate-mocks.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(HERE, '../src/mocks')
const FIXTURE = path.resolve(HERE, 'fixtures/snapshots.json')

const TEXT_BASE = 0x00400000
const DATA_BASE = 0x10010000
const MAX_STEPS = 10000
const MAX_CYCLES = 10000

const REG_NAMES = [
  '$zero', '$at', '$v0', '$v1', '$a0', '$a1', '$a2', '$a3',
  '$t0', '$t1', '$t2', '$t3', '$t4', '$t5', '$t6', '$t7',
  '$s0', '$s1', '$s2', '$s3', '$s4', '$s5', '$s6', '$s7',
  '$t8', '$t9', '$k0', '$k1', '$gp', '$sp', '$fp', '$ra',
]
const REG_NUM = Object.fromEntries(REG_NAMES.map((n, i) => [n, i]))

export const DEFAULT_CONFIG = {
  tableSize: 16,
  counterBits: 2,
  historyBits: 4,
  initialState: 1,
  forwarding: true,
  branchResolution: 'EX',
}
export const PREDICTORS = ['alwaysTaken', 'alwaysNotTaken', 'btfnt', 'oneBit', 'twoBit', 'gshare', 'tournament']

// ───────────────────────────── samples ─────────────────────────────
export const SAMPLES = [
  {
    id: 'simple-loop',
    name: 'Simple loop',
    description: 'Sums 1..5 with a single backward branch. Easy for every dynamic predictor.',
    source: `# Simple loop: sum = 1 + 2 + ... + 5
        li   $t0, 0          # i = 0
        li   $t1, 5          # n = 5
        li   $t2, 0          # sum = 0
LOOP:   addi $t0, $t0, 1     # i++
        add  $t2, $t2, $t0   # sum += i
        bne  $t0, $t1, LOOP  # repeat while i != n
`,
  },
  {
    id: 'conditional-branches',
    name: 'Conditional branches',
    description: 'An if/else inside a loop: a forward branch taken only once plus a backward loop branch. BTFNT shines here.',
    source: `# acc += i, except when i == 3 (special case)
        li   $t0, 0          # i
        li   $t1, 6          # n
        li   $t2, 3          # special value
        li   $t3, 0          # acc
LOOP:   beq  $t0, $t2, SKIP  # forward branch, taken once
        add  $t3, $t3, $t0   # acc += i
        j    NEXT
SKIP:   addi $t3, $t3, 100   # special case
NEXT:   addi $t0, $t0, 1
        bne  $t0, $t1, LOOP  # backward loop branch
`,
  },
  {
    id: 'nested-loop',
    name: 'Nested loops',
    description: 'Outer loop runs 2 times, inner loop 4 times. Branch trace: T T T NT T T T T NT NT.',
    source: `        li   $t2, 0
        li   $t3, 2
OUTER:  li   $t0, 0
        li   $t1, 4
INNER:  addi $t0, $t0, 1
        bne  $t0, $t1, INNER
        addi $t2, $t2, 1
        bne  $t2, $t3, OUTER
`,
  },
  {
    id: 'alternating-pattern',
    name: 'Alternating pattern',
    description: 'A branch that alternates Taken / Not taken. Counters struggle; history-based predictors learn it.',
    source: `# beq alternates: T, NT, T, NT, ...
        li   $t0, 0          # i
        li   $t1, 8          # n
        li   $t2, 0          # odd counter
LOOP:   andi $t3, $t0, 1
        beq  $t3, $zero, SKIP
        addi $t2, $t2, 1
SKIP:   addi $t0, $t0, 1
        bne  $t0, $t1, LOOP
`,
  },
  {
    id: 'data-hazard',
    name: 'Data hazard',
    description: 'Back-to-back dependent ALU instructions. Shows EX/MEM and MEM/WB forwarding.',
    source: `# Each instruction uses the result of the previous one
        li   $t0, 5
        li   $t1, 3
        add  $t2, $t0, $t1   # needs $t1 (EX/MEM) and $t0 (MEM/WB)
        sub  $t3, $t2, $t1   # needs $t2 from EX/MEM
        and  $t4, $t3, $t2   # $t3 from EX/MEM, $t2 from MEM/WB
        or   $t5, $t4, $t3
        add  $t6, $t5, $t4
`,
  },
  {
    id: 'load-use-hazard',
    name: 'Load-use hazard',
    description: 'A load followed by an instruction that uses the loaded value: 1 stall cycle per iteration.',
    source: `# Running sum of an array, written back in place
        .data
array:  .word 3, 7, 1, 9
        .text
        la   $t0, array       # base address
        li   $t1, 4           # count
        li   $t2, 0           # sum
LOOP:   lw   $t3, 0($t0)      # load element
        add  $t2, $t2, $t3    # uses $t3 right away -> stall
        sw   $t2, 0($t0)      # store running sum
        addi $t0, $t0, 4
        addi $t1, $t1, -1
        bne  $t1, $zero, LOOP
`,
  },
  {
    id: 'branch-misprediction',
    name: 'Branch misprediction',
    description: 'A data-dependent branch with an irregular pattern. Every predictor makes mistakes here.',
    source: `# Count the 1s in an irregular array
        .data
vals:   .word 1, 0, 0, 1, 1, 0, 1, 0
        .text
        la   $s0, vals
        li   $t1, 8          # count
        li   $t2, 0          # ones
LOOP:   lw   $t3, 0($s0)
        beq  $t3, $zero, SKIP
        addi $t2, $t2, 1
SKIP:   addi $s0, $s0, 4
        addi $t1, $t1, -1
        bne  $t1, $zero, LOOP
`,
  },
]

// ───────────────────────────── assembler ─────────────────────────────
const R_TYPE = ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'NOR']
const I_ARITH = ['ADDI', 'ANDI', 'ORI']
const BRANCHES = ['BEQ', 'BNE']

const isBranch = (ins) => BRANCHES.includes(ins.op)
const fitsImm16 = (v) => v >= -32768 && v <= 32767

function parseReg(tok, line) {
  const t = tok.trim()
  if (t in REG_NUM) return REG_NUM[t]
  const m = t.match(/^\$(\d+)$/)
  if (m && Number(m[1]) < 32) return Number(m[1])
  throw new Error(`line ${line}: unknown register ${t}`)
}
const parseImm = (tok) => {
  const t = tok.trim()
  return t.startsWith('0x') || t.startsWith('-0x') ? parseInt(t, 16) : parseInt(t, 10)
}

function writeRegOf(ins) {
  if (R_TYPE.includes(ins.op)) return ins.rd
  if ([...I_ARITH, 'LUI', 'LW'].includes(ins.op)) return ins.rt
  return null
}
function sourceRegsOf(ins) {
  if (R_TYPE.includes(ins.op) || BRANCHES.includes(ins.op) || ins.op === 'SW') return [ins.rs, ins.rt]
  if ([...I_ARITH, 'LW'].includes(ins.op)) return [ins.rs]
  return []
}

export function assemble(source) {
  const lines = source.split('\n')
  let seg = 'text'
  const data = []
  const symbols = {}
  const items = []
  let dataAddr = DATA_BASE

  lines.forEach((raw, i) => {
    const line = i + 1
    let s = raw.replace(/#.*/, '').trim()
    if (!s) return
    if (s === '.data') return void (seg = 'data')
    if (s === '.text') return void (seg = 'text')
    let label = null
    const m = s.match(/^([A-Za-z_]\w*):\s*(.*)$/)
    if (m) {
      label = m[1]
      s = m[2].trim()
    }
    if (seg === 'data') {
      if (label) symbols[label] = dataAddr
      const w = s.match(/^\.word\s+(.*)$/)
      if (w) {
        w[1].split(',').forEach((v, k) => {
          data.push({ address: dataAddr, value: parseImm(v), label: k === 0 ? label : null })
          dataAddr += 4
        })
      }
      return
    }
    items.push({ line, label, stmt: s })
  })

  // pass 1 — sizes and label addresses
  let idx = 0
  for (const it of items) {
    if (it.label) symbols[it.label] = TEXT_BASE + 4 * idx
    if (!it.stmt) continue
    const [mn, ...rest] = it.stmt.split(/\s+/)
    const ops = rest.join(' ').split(',').map((x) => x.trim()).filter(Boolean)
    it.mn = mn.toLowerCase()
    it.ops = ops
    it.size = it.mn === 'la' ? 2 : it.mn === 'li' && !fitsImm16(parseImm(ops[1])) ? 2 : 1
    idx += it.size
  }

  // pass 2 — instructions
  const instructions = []
  for (const it of items) {
    if (!it.stmt) continue
    const sourceText = `${it.mn} ${it.ops.join(', ')}`
    const push = (op, fields, text, fromPseudo = false) => {
      const index = instructions.length
      instructions.push({
        index,
        pc: TEXT_BASE + 4 * index,
        line: it.line,
        source: sourceText,
        text,
        op,
        rs: fields.rs ?? null,
        rt: fields.rt ?? null,
        rd: fields.rd ?? null,
        imm: fields.imm ?? null,
        targetAddress: fields.targetAddress ?? null,
        fromPseudo,
      })
    }
    const { mn, ops, line } = it
    const R = (k) => parseReg(ops[k], line)
    const name = (n) => REG_NAMES[n]
    switch (mn) {
      case 'li': {
        const rt = R(0)
        const v = parseImm(ops[1])
        if (fitsImm16(v)) push('ADDI', { rs: 0, rt, imm: v }, `addi ${name(rt)}, $zero, ${v}`, true)
        else {
          push('LUI', { rt: 1, imm: (v >>> 16) & 0xffff }, `lui $at, 0x${((v >>> 16) & 0xffff).toString(16)}`, true)
          push('ORI', { rs: 1, rt, imm: v & 0xffff }, `ori ${name(rt)}, $at, 0x${(v & 0xffff).toString(16)}`, true)
        }
        break
      }
      case 'la': {
        const rt = R(0)
        const addr = symbols[ops[1]]
        if (addr === undefined) throw new Error(`line ${line}: unknown label ${ops[1]}`)
        const hi = (addr >>> 16) & 0xffff
        const lo = addr & 0xffff
        push('LUI', { rt: 1, imm: hi }, `lui $at, 0x${hi.toString(16)}`, true)
        push('ORI', { rs: 1, rt, imm: lo }, `ori ${name(rt)}, $at, 0x${lo.toString(16)}`, true)
        break
      }
      case 'add': case 'sub': case 'and': case 'or': case 'xor': case 'nor': {
        const rd = R(0), rs = R(1), rt = R(2)
        push(mn.toUpperCase(), { rd, rs, rt }, `${mn} ${name(rd)}, ${name(rs)}, ${name(rt)}`)
        break
      }
      case 'addi': case 'andi': case 'ori': {
        const rt = R(0), rs = R(1), imm = parseImm(ops[2])
        push(mn.toUpperCase(), { rt, rs, imm }, `${mn} ${name(rt)}, ${name(rs)}, ${imm}`)
        break
      }
      case 'lui': {
        const rt = R(0), imm = parseImm(ops[1])
        push('LUI', { rt, imm }, `lui ${name(rt)}, ${imm}`)
        break
      }
      case 'lw': case 'sw': {
        const rt = R(0)
        const m = ops[1].match(/^(-?\w*)\((\$\w+)\)$/)
        if (!m) throw new Error(`line ${line}: bad address ${ops[1]}`)
        const imm = m[1] ? parseImm(m[1]) : 0
        const rs = parseReg(m[2], line)
        push(mn.toUpperCase(), { rt, rs, imm }, `${mn} ${name(rt)}, ${imm}(${name(rs)})`)
        break
      }
      case 'beq': case 'bne': {
        const rs = R(0), rt = R(1)
        const targetAddress = symbols[ops[2]]
        if (targetAddress === undefined) throw new Error(`line ${line}: unknown label ${ops[2]}`)
        push(mn.toUpperCase(), { rs, rt, targetAddress }, `${mn} ${name(rs)}, ${name(rt)}, ${ops[2]}`)
        break
      }
      case 'j': {
        const targetAddress = symbols[ops[0]]
        if (targetAddress === undefined) throw new Error(`line ${line}: unknown label ${ops[0]}`)
        push('J', { targetAddress }, `j ${ops[0]}`)
        break
      }
      default:
        throw new Error(`line ${line}: unsupported instruction ${mn}`)
    }
  }
  const labels = Object.keys(symbols).length
  return { instructions, symbols, data, stats: { instructions: instructions.length, labels } }
}

// ───────────────────────────── ALU ─────────────────────────────
function alu(ins, a, b) {
  const out = { result: null, taken: null, memAddr: null, storeData: null }
  switch (ins.op) {
    case 'ADD': out.result = (a + b) | 0; break
    case 'SUB': out.result = (a - b) | 0; break
    case 'AND': out.result = a & b; break
    case 'OR': out.result = a | b; break
    case 'XOR': out.result = a ^ b; break
    case 'NOR': out.result = ~(a | b); break
    case 'ADDI': out.result = (a + ins.imm) | 0; break
    case 'ANDI': out.result = a & (ins.imm & 0xffff); break
    case 'ORI': out.result = a | (ins.imm & 0xffff); break
    case 'LUI': out.result = (ins.imm << 16) | 0; break
    case 'LW': out.memAddr = (a + ins.imm) >>> 0; break
    case 'SW': out.memAddr = (a + ins.imm) >>> 0; out.storeData = b; break
    case 'BEQ': out.taken = a === b; break
    case 'BNE': out.taken = a !== b; break
    case 'J': break
    default: throw new Error(`ALU: unsupported ${ins.op}`)
  }
  return out
}

const regsObject = (regs) => Object.fromEntries(REG_NAMES.map((n, i) => [n, regs[i]]))

// ───────────────────────────── functional execution (trace mode) ─────────────────────────────
export function execute(program, data) {
  const regs = new Array(32).fill(0)
  const mem = new Map(data.map((d) => [d.address, d.value]))
  const steps = []
  const trace = []
  let pc = TEXT_BASE
  while (true) {
    const index = (pc - TEXT_BASE) / 4
    if (index < 0 || index >= program.length) break
    if (steps.length >= MAX_STEPS) throw new Error('STEP_LIMIT')
    const ins = program[index]
    const a = ins.rs != null ? regs[ins.rs] : 0
    const b = ins.rt != null ? regs[ins.rt] : 0
    const r = alu(ins, a, b)
    let next = pc + 4
    let changedRegister = null
    let value = null
    let branch = null
    const w = writeRegOf(ins)
    if (ins.op === 'LW') r.result = mem.get(r.memAddr) ?? 0
    if (ins.op === 'SW') mem.set(r.memAddr, r.storeData)
    if (w != null && w !== 0) {
      regs[w] = r.result
      changedRegister = REG_NAMES[w]
      value = r.result
    }
    if (isBranch(ins)) {
      const n = trace.length + 1
      branch = { n, taken: r.taken, a, b }
      trace.push({ n, pc, text: ins.text, target: ins.targetAddress, taken: r.taken })
      if (r.taken) next = ins.targetAddress
    }
    if (ins.op === 'J') next = ins.targetAddress
    steps.push({ i: steps.length, index, pc, text: ins.text, changedRegister, value, branch, registers: regsObject(regs) })
    pc = next
  }
  const finalRegisters = Object.fromEntries(
    REG_NAMES.map((n, i) => [n, regs[i]]).filter(([n, v]) => v !== 0 || n === '$zero').filter(([n]) => n !== '$zero'),
  )
  return { instructionsExecuted: steps.length, steps, finalRegisters, trace, finalMemory: Object.fromEntries(mem), regs }
}

// ───────────────────────────── predictors ─────────────────────────────
const COUNTER_LABELS = { 1: ['NT', 'T'], 2: ['SNT', 'WNT', 'WT', 'ST'] }
const counterLabel = (v, bits) => COUNTER_LABELS[bits]?.[v] ?? String(v)
const PRED_NAMES = {
  alwaysTaken: 'Always taken', alwaysNotTaken: 'Always not taken', btfnt: 'BTFNT',
  oneBit: '1-bit', twoBit: '2-bit', gshare: 'GShare', tournament: 'Tournament',
}

export function makePredictor(type, cfg) {
  const size = cfg.tableSize
  const bits = type === 'oneBit' ? 1 : cfg.counterBits
  const max = (1 << bits) - 1
  const half = 1 << (bits - 1)
  const init = type === 'oneBit'
    ? (cfg.initialState >= (1 << (cfg.counterBits - 1)) ? 1 : 0)
    : Math.min(cfg.initialState, max)
  const hb = cfg.historyBits
  const hmask = (1 << hb) - 1
  const pcIdx = (pc) => (pc >>> 2) % size
  const sat = (v) => Math.max(0, Math.min(max, v))
  const bump = (v, t) => sat(v + (t ? 1 : -1))
  const tk = (v) => v >= half

  if (type === 'alwaysTaken' || type === 'alwaysNotTaken' || type === 'btfnt') {
    const rule = (pc, target) => type === 'alwaysTaken' ? true : type === 'alwaysNotTaken' ? false : target < pc
    return {
      predict: (pc, target) => ({ taken: rule(pc, target), index: null }),
      update: () => '',
      state: () => ({ type }),
      describe: (pc, target) =>
        type === 'btfnt' ? `${target < pc ? 'backward' : 'forward'} branch → predict ${rule(pc, target) ? 'Taken' : 'Not taken'}`
          : `${PRED_NAMES[type]} → predict ${rule(pc, target) ? 'Taken' : 'Not taken'}`,
    }
  }

  if (type === 'oneBit' || type === 'twoBit') {
    const table = new Array(size).fill(init)
    return {
      predict: (pc) => ({ taken: tk(table[pcIdx(pc)]), index: pcIdx(pc) }),
      update: (pc, _t, taken) => {
        const i = pcIdx(pc)
        const before = table[i]
        table[i] = type === 'oneBit' ? (taken ? 1 : 0) : bump(before, taken)
        return `Predictor entry ${i}: ${counterLabel(before, bits)} → ${counterLabel(table[i], bits)}`
      },
      state: () => ({ type, table: [...table] }),
      describe: (pc) => `predictor entry ${pcIdx(pc)} = ${counterLabel(table[pcIdx(pc)], bits)} → predict ${tk(table[pcIdx(pc)]) ? 'Taken' : 'Not taken'}`,
    }
  }

  if (type === 'gshare') {
    const table = new Array(size).fill(init)
    let ghr = 0
    const gIdx = (pc) => ((pc >>> 2) ^ ghr) % size
    const ghrStr = () => ghr.toString(2).padStart(hb, '0')
    return {
      predict: (pc) => ({ taken: tk(table[gIdx(pc)]), index: gIdx(pc) }),
      update: (pc, _t, taken) => {
        const i = gIdx(pc)
        const before = table[i]
        const g0 = ghrStr()
        table[i] = bump(before, taken)
        ghr = ((ghr << 1) | (taken ? 1 : 0)) & hmask
        return `GShare entry ${i}: ${counterLabel(before, bits)} → ${counterLabel(table[i], bits)}, GHR ${g0} → ${ghrStr()}`
      },
      state: () => ({ type, ghr, historyBits: hb, table: [...table] }),
      describe: (pc) => `gshare entry ${gIdx(pc)} (PC⊕GHR) = ${counterLabel(table[gIdx(pc)], bits)} → predict ${tk(table[gIdx(pc)]) ? 'Taken' : 'Not taken'}`,
    }
  }

  if (type === 'tournament') {
    const localHistory = new Array(size).fill(0)
    const localTable = new Array(size).fill(init)
    const globalTable = new Array(size).fill(init)
    const selector = new Array(size).fill(1) // 0–1 prefer local, 2–3 prefer global
    let ghr = 0
    let chosen = null
    const parts = (pc) => {
      const i = pcIdx(pc)
      const li = localHistory[i] % size
      const gi = ghr % size
      const lp = tk(localTable[li])
      const gp = tk(globalTable[gi])
      const ch = selector[i] >= 2 ? 'global' : 'local'
      return { i, li, gi, lp, gp, ch, taken: ch === 'global' ? gp : lp }
    }
    return {
      predict: (pc) => {
        const p = parts(pc)
        return { taken: p.taken, index: p.i }
      },
      update: (pc, _t, taken) => {
        const p = parts(pc)
        const selBefore = selector[p.i]
        if (p.lp !== p.gp) selector[p.i] = Math.max(0, Math.min(3, selector[p.i] + (p.gp === taken ? 1 : -1)))
        localTable[p.li] = bump(localTable[p.li], taken)
        globalTable[p.gi] = bump(globalTable[p.gi], taken)
        localHistory[p.i] = ((localHistory[p.i] << 1) | (taken ? 1 : 0)) & hmask
        ghr = ((ghr << 1) | (taken ? 1 : 0)) & hmask
        chosen = p.ch
        const sel = selBefore !== selector[p.i] ? `, selector ${p.i}: ${selBefore} → ${selector[p.i]}` : ''
        return `Tournament used ${p.ch} (local ${p.lp ? 'T' : 'NT'}, global ${p.gp ? 'T' : 'NT'})${sel}`
      },
      state: () => ({
        type, ghr, historyBits: hb,
        localHistory: [...localHistory], localTable: [...localTable], globalTable: [...globalTable],
        selector: [...selector], chosen,
      }),
      describe: (pc) => {
        const p = parts(pc)
        return `selector ${p.i} picks ${p.ch} → predict ${p.taken ? 'Taken' : 'Not taken'}`
      },
    }
  }
  throw new Error(`UNKNOWN_PREDICTOR ${type}`)
}

// ───────────────────────────── trace replay (/api/run) ─────────────────────────────
const round2 = (x) => Math.round(x * 100) / 100

export function replay(trace, type, cfg) {
  const p = makePredictor(type, cfg)
  const perBranch = trace.map((b) => {
    const stateBefore = p.state()
    const { taken: predicted, index } = p.predict(b.pc, b.target)
    p.update(b.pc, b.target, b.taken)
    return { n: b.n, pc: b.pc, predicted, actual: b.taken, correct: predicted === b.taken, index, stateBefore, stateAfter: p.state() }
  })
  const correct = perBranch.filter((x) => x.correct).length
  return {
    predictor: type,
    accuracy: trace.length ? round2((100 * correct) / trace.length) : 0,
    correct,
    incorrect: trace.length - correct,
    perBranch,
  }
}

// ───────────────────────────── control signals (assumed shape — see README) ─────────────────────────────
function controlFor(ins) {
  const base = { RegDst: 0, RegWrite: 0, ALUSrc: 0, ALUOp: '00', MemRead: 0, MemWrite: 0, MemToReg: 0, Branch: 0, Jump: 0 }
  if (R_TYPE.includes(ins.op)) return { ...base, RegDst: 1, RegWrite: 1, ALUOp: '10' }
  if (ins.op === 'ADDI') return { ...base, ALUSrc: 1, RegWrite: 1 }
  if (['ANDI', 'ORI', 'LUI'].includes(ins.op)) return { ...base, ALUSrc: 1, RegWrite: 1, ALUOp: '11' }
  if (ins.op === 'LW') return { ...base, ALUSrc: 1, RegWrite: 1, MemRead: 1, MemToReg: 1 }
  if (ins.op === 'SW') return { ...base, RegDst: 'X', ALUSrc: 1, MemWrite: 1, MemToReg: 'X' }
  if (isBranch(ins)) return { ...base, RegDst: 'X', ALUOp: '01', MemToReg: 'X', Branch: 1 }
  if (ins.op === 'J') return { ...base, RegDst: 'X', ALUSrc: 'X', ALUOp: 'XX', MemToReg: 'X', Jump: 1 }
  return base
}

// ───────────────────────────── 5-stage pipeline (/api/pipeline) ─────────────────────────────
export function runPipeline(asm, type, cfg, { withControlSignals = true } = {}) {
  const program = asm.instructions
  const reverseSymbols = Object.fromEntries(Object.entries(asm.symbols).map(([k, v]) => [v, k]))
  const where = (addr) => reverseSymbols[addr] ?? `0x${addr.toString(16).padStart(8, '0')}`
  const inRange = (pc) => pc >= TEXT_BASE && (pc - TEXT_BASE) / 4 < program.length
  const regs = new Array(32).fill(0)
  const mem = new Map(asm.data.map((d) => [d.address, d.value]))
  const pred = makePredictor(type, cfg)
  const mnem = (ins) => ins.text.split(' ')[0]
  const live = (x) => (x && x.valid ? x : null)

  let pc = TEXT_BASE
  let prev = { IF: null, ID: null, EX: null, MEM: null, WB: null }
  let stallPrev = false
  let redirectedTo = null
  const snapshots = []
  const m = { fetched: 0, flushed: 0, retired: 0, stall: 0, branches: 0, mispred: 0 }

  for (let cycle = 1; cycle <= MAX_CYCLES; cycle++) {
    const events = []
    const cur = {
      WB: live(prev.MEM),
      MEM: live(prev.EX),
      EX: stallPrev ? null : live(prev.ID),
      ID: stallPrev ? prev.ID : live(prev.IF),
      IF: null,
    }

    // IF — fetch + predict
    let fetchEvent = null
    if (stallPrev) cur.IF = prev.IF
    else if (inRange(pc)) {
      const ins = program[(pc - TEXT_BASE) / 4]
      const f = { ins, index: ins.index, pc, valid: true, writeReg: writeRegOf(ins) }
      let next = pc + 4
      if (redirectedTo != null) fetchEvent = `Fetch from correct path (${where(redirectedTo)})`
      else if (cycle === 1) fetchEvent = `Fetch ${ins.text}`
      if (isBranch(ins)) {
        const desc = pred.describe(pc, ins.targetAddress)
        const p = pred.predict(pc, ins.targetAddress)
        f.predTaken = p.taken
        next = p.taken ? ins.targetAddress : pc + 4
        fetchEvent = `${mnem(ins)} fetched: ${desc}`
      } else if (ins.op === 'J') {
        next = ins.targetAddress
        fetchEvent = `j fetched: jump resolved in IF → next PC ${where(next)} (no penalty)`
      }
      cur.IF = f
      m.fetched++
      pc = next
    } else if (redirectedTo != null) {
      fetchEvent = `Nothing to fetch: PC ${where(redirectedTo)} is past the end of the program`
    }
    redirectedTo = null

    // WB — write back + retire
    let retired = 0
    const changedRegisters = []
    const retireEvents = []
    if (cur.WB) {
      retired = 1
      m.retired++
      const w = cur.WB.writeReg
      if (w != null && w !== 0) {
        regs[w] = cur.WB.result
        changedRegisters.push(REG_NAMES[w])
        retireEvents.push(`${mnem(cur.WB.ins)} ${REG_NAMES[w]} retired: ${REG_NAMES[w]} = ${cur.WB.result}`)
      } else retireEvents.push(`${cur.WB.ins.text} retired`)
    }

    // MEM — data memory
    let memoryAccess = null
    const memEvents = []
    if (cur.MEM) {
      const x = cur.MEM
      if (x.ins.op === 'LW') {
        x.result = mem.get(x.memAddr) ?? 0
        memoryAccess = { type: 'read', address: x.memAddr, value: x.result }
        memEvents.push(`lw reads Mem[0x${x.memAddr.toString(16).padStart(8, '0')}] = ${x.result}`)
      } else if (x.ins.op === 'SW') {
        mem.set(x.memAddr, x.storeData)
        memoryAccess = { type: 'write', address: x.memAddr, value: x.storeData }
        memEvents.push(`sw writes ${x.storeData} to Mem[0x${x.memAddr.toString(16).padStart(8, '0')}]`)
      }
    }

    // EX — ALU, forwarding, branch resolution
    const forwarding = { A: 'NONE', B: 'NONE' }
    let branchResolved = null
    let flush = null
    const exEvents = []
    if (cur.EX) {
      const e = cur.EX
      const ins = e.ins
      const usesB = R_TYPE.includes(ins.op) || isBranch(ins) || ins.op === 'SW'
      const operand = (r, which) => {
        if (r == null) return 0
        if (cfg.forwarding && r !== 0) {
          if (cur.MEM && cur.MEM.writeReg === r && cur.MEM.ins.op !== 'LW') {
            forwarding[which] = 'EX_MEM'
            return cur.MEM.result
          }
          if (cur.WB && cur.WB.writeReg === r) {
            forwarding[which] = 'MEM_WB'
            return cur.WB.result
          }
        }
        return regs[r]
      }
      const a = ins.op === 'LUI' || ins.op === 'J' ? 0 : operand(ins.rs, 'A')
      const b = usesB ? operand(ins.rt, 'B') : 0
      const r = alu(ins, a, b)
      e.result = r.result
      e.memAddr = r.memAddr
      e.storeData = r.storeData

      const fw = (k) => (forwarding[k] === 'EX_MEM' ? 'EX/MEM' : 'MEM/WB')
      const fa = forwarding.A !== 'NONE'
      const fb = forwarding.B !== 'NONE'
      if (fa && fb) exEvents.push(`Forward ${REG_NAMES[ins.rs]} from ${fw('A')} and ${REG_NAMES[ins.rt]} from ${fw('B')} to ${mnem(ins)}`)
      else if (fa) exEvents.push(`Forward ${REG_NAMES[ins.rs]} from ${fw('A')} to ALU input A (${ins.text})`)
      else if (fb) exEvents.push(`Forward ${REG_NAMES[ins.rt]} from ${fw('B')} to ALU input B (${ins.text})`)

      if (isBranch(ins)) {
        const taken = r.taken
        const correct = e.predTaken === taken
        const T = (t) => (t ? 'Taken' : 'Not taken')
        const rel = a === b ? '=' : '≠'
        exEvents.push(`${mnem(ins)} resolved: ${a} ${rel} ${b} → ${T(taken)}, predicted ${T(e.predTaken)} → ${correct ? 'correct' : 'MISPREDICT'}`)
        m.branches++
        branchResolved = { pc: e.pc, predicted: e.predTaken, actual: taken, correct }
        if (!correct) {
          m.mispred++
          const flushed = []
          if (cur.ID) { cur.ID.valid = false; flushed.push(cur.ID.index) }
          if (cur.IF) { cur.IF.valid = false; flushed.push(cur.IF.index) }
          if (cur.IF && !cur.IF.valid) fetchEvent = null // the fetch just happened on the wrong path
          m.flushed += flushed.length
          flush = { flushedIndexes: flushed }
          pc = taken ? ins.targetAddress : e.pc + 4
          redirectedTo = pc
          exEvents.push(flushed.length
            ? `Flush ${flushed.length} wrong-path instruction${flushed.length > 1 ? 's' : ''}, redirect PC to ${where(pc)}`
            : `No wrong-path instructions were fetched; redirect PC to ${where(pc)}`)
        }
        const upd = pred.update(e.pc, ins.targetAddress, taken)
        if (upd) exEvents.push(upd)
      }
    }

    // ID — hazard detection
    let stall = false
    const idEvents = []
    if (cur.ID && cur.ID.valid) {
      const srcs = sourceRegsOf(cur.ID.ins).filter((r) => r !== 0)
      const producers = cfg.forwarding ? [cur.EX].filter((p) => p && p.ins.op === 'LW') : [cur.EX, cur.MEM].filter(Boolean)
      const hit = producers.find((p) => p.writeReg != null && p.writeReg !== 0 && srcs.includes(p.writeReg))
      if (hit) {
        stall = true
        m.stall++
        idEvents.push(cfg.forwarding
          ? `Load-use hazard: ${cur.ID.ins.text} needs ${REG_NAMES[hit.writeReg]} from ${hit.ins.text} → stall 1 cycle, bubble into EX`
          : `RAW hazard (no forwarding): ${cur.ID.ins.text} waits for ${REG_NAMES[hit.writeReg]} from ${hit.ins.text} → stall`)
      }
    }

    const view = (st, name) => {
      if (!st) return null
      const v = { index: st.index, text: st.ins.text, valid: st.valid }
      if (isBranch(st.ins) && ['IF', 'ID', 'EX'].includes(name)) v.prediction = { taken: st.predTaken }
      return v
    }
    const snap = {
      cycle,
      pc,
      stages: { IF: view(cur.IF, 'IF'), ID: view(cur.ID, 'ID'), EX: view(cur.EX, 'EX'), MEM: view(cur.MEM, 'MEM'), WB: view(cur.WB, 'WB') },
      stall,
      flush,
      forwarding,
      branchResolved,
      registers: regsObject(regs),
      changedRegisters,
      memoryAccess,
      predictorState: pred.state(),
      retired,
      events: [...(fetchEvent ? [fetchEvent] : []), ...exEvents, ...idEvents, ...memEvents, ...retireEvents],
    }
    if (withControlSignals) {
      const cs = (st) => (st && st.valid ? controlFor(st.ins) : null)
      snap.controlSignals = { ID: cs(cur.ID), EX: cs(cur.EX), MEM: cs(cur.MEM), WB: cs(cur.WB) }
    }
    snapshots.push(snap)

    stallPrev = stall
    prev = cur
    const anyLive = [cur.IF, cur.ID, cur.EX, cur.MEM].some((s) => s && s.valid)
    if (!anyLive && !inRange(pc)) break
  }

  const cycles = snapshots.length
  const correct = m.branches - m.mispred
  const metrics = {
    totalCycles: cycles,
    retiredInstructions: m.retired,
    fetched: m.fetched,
    flushedInstructions: m.flushed,
    stallCycles: m.stall,
    CPI: m.retired ? round2(cycles / m.retired) : 0,
    IPC: cycles ? round2(m.retired / cycles) : 0,
    branches: m.branches,
    mispredictions: m.mispred,
    accuracy: m.branches ? round2((100 * correct) / m.branches) : 0,
    mispredictionRate: m.branches ? round2((100 * m.mispred) / m.branches) : 0,
  }
  const final = {
    registers: regsObject(regs),
    memory: Object.fromEntries([...mem.entries()].map(([k, v]) => [String(k), v])),
    cycles,
    retired: m.retired,
    fetched: m.fetched,
    flushed: m.flushed,
    stallCycles: m.stall,
  }
  return { snapshots, metrics, final, regs }
}

// ───────────────────────────── build all mocks ─────────────────────────────
const write = (rel, obj, pretty = true) => {
  const file = path.join(OUT, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(obj, null, pretty ? 2 : 0) + '\n')
}

function buildScenario(sample) {
  const asm = assemble(sample.source)
  const exec = execute(asm.instructions, asm.data)
  const compile = { ok: true, ...asm }
  const results = PREDICTORS.map((p) => replay(exec.trace, p, DEFAULT_CONFIG))
  const ranking = [...results].sort((x, y) => y.accuracy - x.accuracy).map((r) => r.predictor)
  const run = {
    ok: true,
    program: { instructions: asm.instructions },
    execution: {
      instructionsExecuted: exec.instructionsExecuted,
      steps: exec.steps,
      finalRegisters: exec.finalRegisters,
    },
    trace: exec.trace,
    results,
    ranking,
    winner: ranking[0],
  }
  const pipelines = {}
  for (const p of PREDICTORS) {
    const res = runPipeline(asm, p, DEFAULT_CONFIG)
    const matches = REG_NAMES.every((_, i) => res.regs[i] === exec.regs[i])
    pipelines[p] = {
      ok: true,
      program: { instructions: asm.instructions },
      snapshots: res.snapshots,
      metrics: res.metrics,
      final: res.final,
      check: { matchesReference: matches },
    }
  }
  const cmpResults = PREDICTORS.map((p) => ({ predictor: p, metrics: pipelines[p].metrics }))
  const best = [...cmpResults].sort(
    (x, y) => x.metrics.totalCycles - y.metrics.totalCycles || x.metrics.mispredictions - y.metrics.mispredictions,
  )[0]
  const compare = { ok: true, results: cmpResults, winner: best.predictor }
  return { asm, exec, compile, run, pipelines, compare }
}

function main() {
  const meta = { generatedWith: { ...DEFAULT_CONFIG }, note: 'Generated by scripts/generate-mocks.mjs — mock data, not engine output.' }
  write('samples.json', SAMPLES)
  write('error.json', {
    ok: false,
    error: {
      code: 'COMPILE_ERROR',
      message: 'Assembly failed: 1 error',
      details: [{ line: 3, message: 'Unknown register $t12' }],
    },
  })
  write('meta.json', meta)

  const sizes = []
  for (const sample of SAMPLES) {
    const sc = buildScenario(sample)
    const n = sc.exec.trace.map((t) => (t.taken ? 'T' : 'NT')).join(' ')
    console.log(`${sample.id.padEnd(22)} instr=${sc.asm.instructions.length} executed=${sc.exec.instructionsExecuted} trace=[${n}]`)
    for (const p of PREDICTORS) {
      const mt = sc.pipelines[p].metrics
      if (!sc.pipelines[p].check.matchesReference) throw new Error(`${sample.id}/${p}: pipeline result differs from reference`)
      console.log(`   ${p.padEnd(15)} acc=${String(sc.run.results.find((r) => r.predictor === p).accuracy).padEnd(6)} cycles=${mt.totalCycles} CPI=${mt.CPI} stalls=${mt.stallCycles} flushed=${mt.flushedInstructions}`)
    }

    if (sample.id === 'nested-loop') {
      // Canonical files: overlay the pipeline team's real cycles 1–9 and drop controlSignals (not produced by the engine yet).
      const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
      const canonical = buildScenario(sample)
      const plain = runPipeline(canonical.asm, 'twoBit', DEFAULT_CONFIG, { withControlSignals: false })
      const cmpKeys = ['cycle', 'pc', 'stages', 'stall', 'flush', 'forwarding', 'branchResolved', 'changedRegisters', 'memoryAccess', 'predictorState', 'retired']
      fixture.snapshots.forEach((fs9, k) => {
        const gen = plain.snapshots[k]
        for (const key of cmpKeys) {
          if (JSON.stringify(fs9[key]) !== JSON.stringify(gen[key])) {
            throw new Error(`fixture mismatch at cycle ${fs9.cycle}, field ${key}:\n fixture ${JSON.stringify(fs9[key])}\n generated ${JSON.stringify(gen[key])}`)
          }
        }
        for (const [r, v] of Object.entries(fs9.registers)) {
          if (gen.registers[r] !== v) throw new Error(`fixture register mismatch at cycle ${fs9.cycle}: ${r}`)
        }
        plain.snapshots[k] = { ...gen, events: fs9.events } // fixture events verbatim, full register file
      })
      console.log(`   ✓ cycles 1–${fixture.snapshots.length} match scripts/fixtures/snapshots.json`)
      write('compile.json', sc.compile)
      write('run.json', sc.run)
      write('pipeline.json', {
        ok: true,
        program: { instructions: sc.asm.instructions },
        snapshots: plain.snapshots,
        metrics: plain.metrics,
        final: plain.final,
        check: { matchesReference: true },
      })
      write('pipelineCompare.json', sc.compare)
      for (const p of PREDICTORS.filter((x) => x !== 'twoBit')) write(`scenarios/nested-loop/pipeline.${p}.json`, sc.pipelines[p], false)
      sizes.push(['nested-loop', plain.metrics])
    } else {
      write(`scenarios/${sample.id}/compile.json`, sc.compile, false)
      write(`scenarios/${sample.id}/run.json`, sc.run, false)
      write(`scenarios/${sample.id}/pipelineCompare.json`, sc.compare, false)
      for (const p of PREDICTORS) write(`scenarios/${sample.id}/pipeline.${p}.json`, sc.pipelines[p], false)
    }
  }
  console.log('\nnested-loop twoBit metrics:', JSON.stringify(sizes[0][1]))
}

main()
