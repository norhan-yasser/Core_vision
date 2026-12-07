import test from 'node:test';
import assert from 'node:assert/strict';
import { assemble, TEXT_BASE, DATA_BASE, parseRegister } from '../src/parser/index.js';
import { getControlSignals } from '../src/control/controlUnit.js';

// ops allowed by pipeline-contracts.md
const CONTRACT_OPS = new Set(['ADD', 'ADDI', 'SUB', 'AND', 'OR', 'XOR', 'NOR', 'ANDI', 'ORI', 'LUI',
  'LW', 'SW', 'BEQ', 'BNE', 'J', 'JAL', 'JR', 'NOP']);

const LOOP_PROGRAM = `
.data
array: .word 10, 20, 30, 40
.text
main:
li $t0, 0   # counter
li $t1, 4
LOOP:
beq $t0, $t1, END
addi $t0, $t0, 1
j LOOP
END:
add $s0, $t0, $zero
`;

// every instruction must follow section 1 of pipeline-contracts.md
function assertContract(p) {
  p.instructions.forEach((ins, i) => {
    assert.equal(ins.index, i);
    assert.equal(ins.pc, TEXT_BASE + 4 * i);
    assert.ok(Number.isInteger(ins.line));
    assert.equal(typeof ins.text, 'string');
    assert.equal(typeof ins.source, 'string');
    assert.ok(CONTRACT_OPS.has(ins.op), `op ${ins.op} is not in the contract`);
    for (const r of ['rs', 'rt', 'rd']) assert.ok(ins[r] === null || (ins[r] >= 0 && ins[r] <= 31));
    assert.ok(ins.imm === null || Number.isInteger(ins.imm));
    assert.ok(ins.targetAddress === null || Number.isInteger(ins.targetAddress));
  });
}

test('example from the task file', () => {
  const p = assemble('.text\nmain:\nli $t0, 5\nadd $s0, $t0, $zero');
  assert.deepEqual(p.errors, []);
  assert.equal(p.symbols.main, TEXT_BASE);
  const [a, b] = p.instructions;
  assert.equal(a.op, 'ADDI'); assert.equal(a.rs, 0); assert.equal(a.rt, 8);
  assert.equal(a.imm, 5); assert.equal(a.line, 3); assert.equal(a.fromPseudo, true);
  assert.equal(a.source, 'li $t0, 5');
  assert.equal(a.text, 'addi $t0, $zero, 5');
  assert.equal(b.op, 'ADD'); assert.equal(b.rs, 8); assert.equal(b.rt, 0);
  assert.equal(b.rd, 16); assert.equal(b.line, 4); assert.equal(b.fromPseudo, false);
  assert.equal(b.pc, TEXT_BASE + 4);
  assertContract(p);
});

test('labels (forward + backward), branch/jump targets, data', () => {
  const p = assemble(LOOP_PROGRAM);
  assert.deepEqual(p.errors, []);
  assert.equal(p.symbols.LOOP, TEXT_BASE + 8);
  assert.equal(p.symbols.END, TEXT_BASE + 0x14);
  assert.equal(p.symbols.array, DATA_BASE);
  const beq = p.instructions.find((i) => i.op === 'BEQ');
  const j = p.instructions.find((i) => i.op === 'J');
  assert.equal(beq.targetAddress, p.symbols.END);   // forward
  assert.equal(j.targetAddress, p.symbols.LOOP);    // backward
  assert.equal(beq.text, 'beq $t0, $t1, END');
  assert.deepEqual(p.data[0], { address: DATA_BASE, value: 10, label: 'array' });
  assert.equal(p.data.length, 4);
  assertContract(p);
});

test('all supported instructions assemble to contract ops (addu/subu -> ADD/SUB)', () => {
  const src = `
.text
top:
add $t0,$t1,$t2
addu $t0,$t1,$t2
sub $t0,$t1,$t2
subu $t0,$t1,$t2
and $t0,$t1,$t2
or $t0,$t1,$t2
xor $t0,$t1,$t2
nor $t0,$t1,$t2
addi $t0,$t1,-5
andi $t0,$t1,0xFF
ori $t0,$t1,7
lui $t0, 0x1001
lw $t0, 4($sp)
sw $t0, 0($sp)
beq $t0,$t1,top
bne $t0,$t1,top
jal top
jr $ra
j top`;
  const p = assemble(src);
  assert.deepEqual(p.errors, []);
  assert.equal(p.instructions.length, 19);
  assertContract(p);
  assert.equal(p.instructions[1].op, 'ADD');
  assert.equal(p.instructions[1].source, 'addu $t0,$t1,$t2'); // source keeps what the user wrote
  assert.equal(p.instructions[1].text, 'add $t0, $t1, $t2');  // text is the real instruction
  assert.equal(p.instructions[3].op, 'SUB');
  assert.deepEqual(new Set(p.instructions.map((i) => i.op)),
    new Set(['ADD', 'SUB', 'AND', 'OR', 'XOR', 'NOR', 'ADDI', 'ANDI', 'ORI', 'LUI', 'LW', 'SW', 'BEQ', 'BNE', 'JAL', 'JR', 'J']));
});

test('lw / sw offset parsing', () => {
  const p = assemble('lw $t0, 8($s0)\nsw $t1, ($s0)\nlw $t2, -4($sp)');
  assert.deepEqual(p.errors, []);
  assert.equal(p.instructions[0].imm, 8);  assert.equal(p.instructions[0].rs, 16); assert.equal(p.instructions[0].rt, 8);
  assert.equal(p.instructions[1].imm, 0);
  assert.equal(p.instructions[2].imm, -4); assert.equal(p.instructions[2].rs, 29);
});

test('pseudo instructions', () => {
  const p = assemble('.data\nx: .word 5\n.text\nli $t0, 0x12345678\nnop\nmove $t1, $t0\nla $t2, x\nli $t3, 40000\nL: nop\nj L');
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.instructions.map((i) => i.op),
    ['LUI', 'ORI', 'NOP', 'ADD', 'LUI', 'ORI', 'ORI', 'NOP', 'J']);
  assert.equal(p.instructions[0].imm, 0x1234);
  assert.equal(p.instructions[1].imm, 0x5678);
  assert.ok(p.instructions.slice(0, 8).every((i) => i.fromPseudo));
  assert.equal(p.instructions[3].rt, 0);                       // move = add rd, rs, $zero
  assert.equal(p.instructions[4].imm, 0x1001);                 // la high half
  assert.equal(p.symbols.L, TEXT_BASE + 7 * 4);                // label AFTER multi-word pseudos
  assert.equal(p.instructions[8].targetAddress, p.symbols.L);
  assert.equal(p.instructions[0].line, 4);                     // all expansions keep the source line
  assert.equal(p.instructions[1].line, 4);
  assert.deepEqual([p.instructions[2].rs, p.instructions[2].rt, p.instructions[2].rd], [null, null, null]);
  assertContract(p);
});

test('data labels: a label with no data does not leak to a later one', () => {
  const p = assemble('.data\nlost:\n.text\nnop\n.data\nb: .word 1');
  assert.deepEqual(p.errors, []);
  assert.equal(p.data[0].label, 'b');
});

test('registers: alias and numeric forms', () => {
  assert.equal(parseRegister('$t0'), 8);
  assert.equal(parseRegister('$8'), 8);
  assert.equal(parseRegister('$zero'), 0);
  assert.equal(parseRegister('$ra'), 31);
  assert.equal(parseRegister('$s8'), 30);
  assert.throws(() => parseRegister('$t12'), /Unknown register \$t12/);
  assert.throws(() => parseRegister('$32'), /0-31/);
  assert.throws(() => parseRegister('t0'), /start with \$/);
});

test('errors: each kind reports the right line', () => {
  const cases = [
    ['nop\nadd $t0, $t1, $t12', 2, /Unknown register \$t12/],
    ['\n\nfoo $t0, $t1', 3, /Unknown instruction "foo"/],
    ['sll $t0, $t1, 2', 1, /Unknown instruction "sll"/],
    ['a: nop\na: nop', 2, /Duplicate label "a"/],
    ['j nowhere', 1, /Undefined label "nowhere"/],
    ['add $t0, $t1', 1, /expects 3 operand/],
    ['addi $t0, $t1, 70000', 1, /out of range/],
    ['ori $t0, $t1, -1', 1, /out of range/],
    ['lw $t0, 99999($sp)', 1, /out of range/],
  ];
  for (const [src, line, re] of cases) {
    const p = assemble(src);
    assert.equal(p.errors.length, 1, src);
    assert.equal(p.errors[0].line, line, src);
    assert.match(p.errors[0].message, re, src);
  }
});

test('multiple errors are all collected; on error the program is empty', () => {
  const p = assemble('# comment\nadd $t0, $t1, $t99\n\nbogus\nj missing # trailing\naddi $t0, $t0, 100000\nnop');
  assert.deepEqual(p.errors.map((e) => e.line), [2, 4, 5, 6]);
  assert.deepEqual(p.instructions, []);
  assert.deepEqual(p.data, []);
  assert.deepEqual(p.symbols, {});
});

test('control signals work directly on assemble() output', () => {
  const sig = (src) => getControlSignals(assemble(src).instructions[0]);
  assert.deepEqual(sig('lw $t0, 0($s0)'),
    { RegDst: 0, RegWrite: 1, ALUSrc: 1, ALUOp: '00', MemRead: 1, MemWrite: 0, MemToReg: 1, Branch: 0, Jump: 0 });
  assert.equal(sig('add $t0,$t1,$t2').RegDst, 1);
  assert.equal(sig('addu $t0,$t1,$t2').RegDst, 1);
  assert.equal(sig('sw $t0, 0($s0)').MemWrite, 1);
  assert.equal(sig('sw $t0, 0($s0)').RegWrite, 0);
  assert.equal(sig('L: beq $t0,$t1,L').Branch, 1);
  assert.equal(sig('L: j L').Jump, 1);
  assert.equal(sig('addi $t0,$t0,1').ALUSrc, 1);
  assert.equal(sig('nop').RegWrite, 0);                                        // nop does nothing
  assert.deepEqual(getControlSignals(null), getControlSignals(undefined));     // bubble
});

// ---- text (real instruction) and source (what the user wrote) ----

test('text/source: li expands to addi, source keeps the pseudo line', () => {
  const [ins] = assemble('        li   $t2, 0').instructions;
  assert.equal(ins.text, 'addi $t2, $zero, 0');
  assert.equal(ins.source, 'li $t2, 0');
  assert.equal(ins.fromPseudo, true);
});

test('text/source: la becomes two instructions, different text, same source', () => {
  const p = assemble('.data\nvalue: .word 21\n.text\nla   $s0, value');
  assert.deepEqual(p.errors, []);
  const [hi, lo] = p.instructions;
  assert.equal(p.instructions.length, 2);
  assert.equal(hi.text, 'lui $at, 0x1001');
  assert.equal(lo.text, 'ori $s0, $at, 0x0000');
  assert.equal(hi.source, 'la $s0, value');
  assert.equal(lo.source, 'la $s0, value');
  assert.ok(hi.fromPseudo && lo.fromPseudo);
});

test('text: one format per instruction kind', () => {
  const p = assemble([
    'FUNC: add $t1,$t0,$t0',
    'lw $t0, 0($s0)',
    'sw $t2, 4($s0)',
    'INNER: bne $t0, $t1, INNER',
    'j END',
    'jal FUNC',
    'jr $ra',
    'andi $t0, $t1, 255',
    'nop',
    'END: addi $t0, $t0, -1',
  ].join('\n'));
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.instructions.map((i) => i.text), [
    'add $t1, $t0, $t0',
    'lw $t0, 0($s0)',
    'sw $t2, 4($s0)',
    'bne $t0, $t1, INNER',
    'j END',
    'jal FUNC',
    'jr $ra',
    'andi $t0, $t1, 0x00ff',
    'nop',
    'addi $t0, $t0, -1',
  ]);
});

test('text/source: a normal instruction has the same text and source', () => {
  const [ins] = assemble('   addi   $t0,  $t0, 1   # comment').instructions;
  assert.equal(ins.text, 'addi $t0, $t0, 1');
  assert.equal(ins.source, 'addi $t0, $t0, 1');
  assert.equal(ins.fromPseudo, false);
});
