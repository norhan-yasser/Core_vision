// Match the editor source against the samples list (whitespace/comment-insensitive).
export const normalizeSource = (src = '') =>
  src
    .split('\n')
    .map((l) => l.replace(/#.*/, '').trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('\n')

export function findSample(samples, source) {
  if (!samples?.length || !source) return null
  const n = normalizeSource(source)
  if (!n) return null
  return samples.find((s) => normalizeSource(s.source) === n) ?? null
}
