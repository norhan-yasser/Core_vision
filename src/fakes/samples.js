const BASE = 0x00400000;
const at = (i) => BASE + 4 * i;
const R = { zero: 0, t0: 8, t1: 9, t2: 10, t3: 11, s0: 16 };

function build(rows) {
  return rows.map((r, i) => ({
    index: i, pc: at(i), line: r.line, source: r.source, text: r.text,
    op: r.op, rs: r.rs ?? null, rt: r.rt ?? null, rd: r.rd ?? null,
    imm: r.imm ?? null, targetAddress: r.target ?? null, fromPseudo: r.fromPseudo ?? false,
  }));
}

export const SAMPLES = [
  {
    id: "nested-loop",
    name: "Nested loops",
    description: "Inner loop runs 4 times inside an outer loop that runs 2 times.",
    source: [
      "        li   $t2, 0",
      "        li   $t3, 2",
      "OUTER:  li   $t0, 0",
      "        li   $t1, 4",
      "INNER:  addi $t0, $t0, 1",
      "        bne  $t0, $t1, INNER",
      "        addi $t2, $t2, 1",
      "        bne  $t2, $t3, OUTER",
    ].join("\n"),
    program: {
      instructions: build([
        { line: 1, source: "li $t2, 0", text: "addi $t2, $zero, 0", op: "ADDI", rt: R.t2, rs: 0, imm: 0, fromPseudo: true },
        { line: 2, source: "li $t3, 2", text: "addi $t3, $zero, 2", op: "ADDI", rt: R.t3, rs: 0, imm: 2, fromPseudo: true },
        { line: 3, source: "li $t0, 0", text: "addi $t0, $zero, 0", op: "ADDI", rt: R.t0, rs: 0, imm: 0, fromPseudo: true },
        { line: 4, source: "li $t1, 4", text: "addi $t1, $zero, 4", op: "ADDI", rt: R.t1, rs: 0, imm: 4, fromPseudo: true },
        { line: 5, source: "addi $t0, $t0, 1", text: "addi $t0, $t0, 1", op: "ADDI", rt: R.t0, rs: R.t0, imm: 1 },
        { line: 6, source: "bne $t0, $t1, INNER", text: "bne $t0, $t1, INNER", op: "BNE", rs: R.t0, rt: R.t1, target: at(4) },
        { line: 7, source: "addi $t2, $t2, 1", text: "addi $t2, $t2, 1", op: "ADDI", rt: R.t2, rs: R.t2, imm: 1 },
        { line: 8, source: "bne $t2, $t3, OUTER", text: "bne $t2, $t3, OUTER", op: "BNE", rs: R.t2, rt: R.t3, target: at(2) },
      ]),
      data: [],
      symbols: { OUTER: at(2), INNER: at(4) },
    },
  },
  {
    id: "simple-loop",
    name: "Simple loop",
    description: "One backward branch that is taken 4 times, then falls through.",
    source: [
      "        li   $t0, 0",
      "        li   $t1, 5",
      "LOOP:   addi $t0, $t0, 1",
      "        bne  $t0, $t1, LOOP",
      "        add  $t2, $t0, $zero",
    ].join("\n"),
    program: {
      instructions: build([
        { line: 1, source: "li $t0, 0", text: "addi $t0, $zero, 0", op: "ADDI", rt: R.t0, rs: 0, imm: 0, fromPseudo: true },
        { line: 2, source: "li $t1, 5", text: "addi $t1, $zero, 5", op: "ADDI", rt: R.t1, rs: 0, imm: 5, fromPseudo: true },
        { line: 3, source: "addi $t0, $t0, 1", text: "addi $t0, $t0, 1", op: "ADDI", rt: R.t0, rs: R.t0, imm: 1 },
        { line: 4, source: "bne $t0, $t1, LOOP", text: "bne $t0, $t1, LOOP", op: "BNE", rs: R.t0, rt: R.t1, target: at(2) },
        { line: 5, source: "add $t2, $t0, $zero", text: "add $t2, $t0, $zero", op: "ADD", rd: R.t2, rs: R.t0, rt: 0 },
      ]),
      data: [],
      symbols: { LOOP: at(2) },
    },
  },
  {
    id: "load-use",
    name: "Load-use hazard",
    description: "lw followed by an instruction that needs the loaded value.",
    source: [
      ".data",
      "value: .word 21",
      ".text",
      "        lui  $s0, 0x1001",
      "        lw   $t0, 0($s0)",
      "        add  $t1, $t0, $t0",
      "        sub  $t2, $t1, $t0",
      "        sw   $t2, 4($s0)",
    ].join("\n"),
    program: {
      instructions: build([
        { line: 4, source: "lui $s0, 0x1001", text: "lui $s0, 0x1001", op: "LUI", rt: R.s0, imm: 0x1001 },
        { line: 5, source: "lw $t0, 0($s0)", text: "lw $t0, 0($s0)", op: "LW", rt: R.t0, rs: R.s0, imm: 0 },
        { line: 6, source: "add $t1, $t0, $t0", text: "add $t1, $t0, $t0", op: "ADD", rd: R.t1, rs: R.t0, rt: R.t0 },
        { line: 7, source: "sub $t2, $t1, $t0", text: "sub $t2, $t1, $t0", op: "SUB", rd: R.t2, rs: R.t1, rt: R.t0 },
        { line: 8, source: "sw $t2, 4($s0)", text: "sw $t2, 4($s0)", op: "SW", rt: R.t2, rs: R.s0, imm: 4 },
      ]),
      data: [{ address: 0x10010000, value: 21, label: "value" }],
      symbols: { value: 0x10010000 },
    },
  },
];
