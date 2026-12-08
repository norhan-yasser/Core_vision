/** Rejects parameter changes that would no longer be the cited paper configuration. */
export function requirePublishedValue(
  config: Readonly<Record<string, unknown>>,
  key: string,
  publishedValue: number,
): number {
  const supplied = config[key];
  if (supplied !== undefined && supplied !== publishedValue) {
    throw new RangeError(`${key} is fixed at ${publishedValue} for this paper-specific predictor ID.`);
  }
  return publishedValue;
}
