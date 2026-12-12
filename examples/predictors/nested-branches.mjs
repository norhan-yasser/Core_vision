import { PipelineBranchPredictor } from '../../dist/predictors/index.js';

// Always-Not-Taken makes the example's prediction outcomes deterministic.
const predictor = new PipelineBranchPredictor('always-not-taken');

// Branch A predicts its sequential path. B and C are then fetched on that path.
const branchA = predictor.predict({ pc: 0x1000, opcode: 'BEQ', targetAddress: 0x1100 });
const branchB = predictor.predict({ pc: 0x1010, opcode: 'BNE', targetAddress: 0x1200 });
const branchC = predictor.predict({ pc: 0x1018, opcode: 'BEQ', targetAddress: 0x1300 });

// A was correct, so its descendants remain in flight.
predictor.update(branchA, false);

// B was wrong. C is a younger nested prediction and is squashed internally.
predictor.update(branchB, true);

console.log(predictor.getStats());
// A: correct, B: mispredicted, C: squashed. No explicit child list is supplied.
