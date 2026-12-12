import type { PendingPredictionContext } from '../../core/base/AbstractBranchPredictor.js';

export function selectSquashed(
  pending: readonly PendingPredictionContext[],
  dynamicIds: readonly string[],
): readonly PendingPredictionContext[] {
  if (!Array.isArray(dynamicIds) || dynamicIds.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw new TypeError('squash() needs an array of non-empty dynamic IDs.');
  }
  const ids = new Set(dynamicIds);
  if (ids.size !== dynamicIds.length) throw new Error('Squashed dynamic IDs must be unique.');
  const byId = new Map(pending.map((context) => [context.branch.dynamicId, context]));
  for (const id of ids) {
    const context = byId.get(id);
    if (!context) throw new Error(`Squashed prediction ${id} is not pending.`);
    if (context.resolved) throw new Error(`Squashed prediction ${id} has already been resolved.`);
  }
  const unresolved = pending.filter((context) => !context.resolved);
  const first = unresolved.findIndex((context) => ids.has(context.branch.dynamicId));
  if (first < 0) return [];
  const younger = unresolved.slice(first);
  const kept = younger.find((context) => !ids.has(context.branch.dynamicId));
  if (kept) {
    throw new Error(`squash() must also cancel the younger pending prediction ${kept.branch.dynamicId}.`);
  }
  return younger;
}
