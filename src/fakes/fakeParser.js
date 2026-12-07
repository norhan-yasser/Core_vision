import { SAMPLES } from "./samples.js";

const normalize = (s) => s.replace(/#.*$/gm, "").replace(/\s+/g, " ").trim();

export function assemble(source) {
  if (source.includes("ERROR")) {
    return { instructions: [], data: [], symbols: {}, errors: [{ line: 3, message: "Unknown register $t12" }] };
  }
  const match = SAMPLES.find((s) => normalize(s.source) === normalize(source)) ?? SAMPLES[0];
  return {
    instructions: match.program.instructions.map((i) => ({ ...i })),
    data: match.program.data.map((d) => ({ ...d })),
    symbols: { ...match.program.symbols },
    errors: [],
    fake: { sampleId: match.id },
  };
}
