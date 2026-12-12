import { PipelineBranchPredictor } from '../../dist/predictors/index.js';

const predictor = new PipelineBranchPredictor('always-not-taken');

// Both younger branches are fetched along the parent's predicted fall-through path.
const parent = predictor.predict({ pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1080 });
const child = predictor.predict({ pc: 0x1004, opcode: 'BNE', targetAddress: 0x1090 });
const grandchild = predictor.predict({ pc: 0x1008, opcode: 'BEQ', targetAddress: 0x10a0 });

// The older parent is actually Taken. Its younger speculative descendants are squashed.
predictor.update(parent, true);

for (const staleTicket of [child, grandchild]) {
  try {
    predictor.update(staleTicket, true);
  } catch (error) {
    console.log(error.message);
  }
}

console.log(predictor.getStats());
