// node run-program.js            -> built-in sample
// node run-program.js my.asm     -> your own file
import { readFileSync, writeFileSync } from 'node:fs';
import { assemble } from './core/assembler/assembler.js';

const SAMPLE = `.data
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

const file = process.argv[2];
const program = assemble(file ? readFileSync(file, 'utf8') : SAMPLE);

writeFileSync(new URL('./program-output.json', import.meta.url), JSON.stringify(program, null, 2));

if (program.errors.length) {
  console.error(`${program.errors.length} error(s):`);
  program.errors.forEach((e) => console.error(`  line ${e.line}: ${e.message}`));
  process.exit(1);
}
console.log(`${program.instructions.length} instructions written to program-output.json`);
