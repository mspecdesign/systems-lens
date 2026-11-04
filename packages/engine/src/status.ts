import { EPSILON, availability, sum, type LinkIndex } from './graph';
import type { Model, Node, Status } from './types';

/** A limited stock at or above this fraction of its limit counts as backed up. */
export const STRAIN_THRESHOLD = 0.9;

const NONE: ReadonlySet<string> = new Set();

/** What a node uses up: its type's process inputs and what its job consumes. */
export function consumedBy(node: Node, model: Model): Set<string> {
  const used = new Set<string>();
  for (const p of model.types?.[node.type]?.processes ?? []) for (const q of Object.keys(p.inputs ?? {})) used.add(q);
  if (node.task) for (const q of Object.keys(model.tasks?.[node.task.kind]?.consume ?? {})) used.add(q);
  return used;
}

/** The quantities a model declares perishable. */
export function perishables(defs: { quantities?: Record<string, { perishable?: boolean }> }): Set<string> {
  return new Set(Object.entries(defs.quantities ?? {}).filter(([, q]) => q.perishable).map(([id]) => id));
}

/**
 * `perishable`: quantities that can't be stored (a person's time), so a full one is never a backlog.
 * `consumed`: what this node's own processes and jobs use up. A full input buffer means well stocked,
 * not backed up; only what a node produces or passes on can back up.
 */
export function deriveStatus(
  node: Node,
  index: LinkIndex,
  perishable: ReadonlySet<string> = NONE,
  consumed: ReadonlySet<string> = NONE,
): Status {
  // A job waiting for materials, or paused at a hold point for a person, needs looking at soon.
  if (node.task && (node.task.started === false || (node.task.waiting === 'attendant' && node.task.remaining > 0))) {
    return 'strained';
  }
  if (node.task && node.task.remaining > 0) return 'working';
  if (node.fogged) return 'fogged';
  if (availability(node) <= 0) return 'failed';
  if (node.task) return 'done';

  for (const [quantity, limit] of Object.entries(node.limits)) {
    if (perishable.has(quantity) || consumed.has(quantity)) continue;
    if (limit > 0 && (node.stocks[quantity] ?? 0) >= limit * STRAIN_THRESHOLD) return 'strained';
  }

  const inRate = sum(index.inflow.get(node.id) ?? {});
  const outRate = sum(index.outflow.get(node.id) ?? {});
  // Starved: something should feed this node, but nothing arrives and nothing is left.
  const fedWith = index.fedWith.get(node.id);
  if (fedWith && inRate <= EPSILON && [...fedWith].every((q) => (node.stocks[q] ?? 0) <= EPSILON)) {
    return 'strained';
  }
  return inRate > EPSILON || outRate > EPSILON || sum(node.activity) > EPSILON ? 'ok' : 'idle';
}
