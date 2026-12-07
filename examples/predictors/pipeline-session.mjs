import { PipelineBranchPredictor } from '../../dist/predictors/index.js';

const predictor = new PipelineBranchPredictor('gshare');
const branch = {
  pc: 0x1000,
  opcode: 'BNE',
  targetAddress: 0x0ff0,
};

// Fetch stage: ask for a direction prediction and use its next address.
const ticket = predictor.predict(branch);
console.log({
  predictedTaken: ticket.predictedTaken,
  predictedNextAddress: `0x${ticket.predictedNextAddress.toString(16)}`,
});

// Execute stage: pass the actual condition result. No dynamic ID or cycle is needed.
const actualTaken = true;
predictor.update(ticket, actualTaken);

console.log(predictor.getStats(120));
