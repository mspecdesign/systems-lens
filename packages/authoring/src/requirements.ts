import type { Recipe } from './recipe';

export interface Requirements {
  /** How many of each made item still have to be made: the work orders. */
  make: Record<string, number>;
  /** Each bought item (or material): how much the rest of the order needs, what's on hand, and the shortfall. */
  buy: Record<string, { need: number; onHand: number; short: number }>;
}

/**
 * Material requirements planning, the standard way: start from what's left to deliver, walk down
 * the bill of materials, and net off what's already on hand at each level, and jobs already
 * running. What's left is what to make (work orders) and what to buy (shortages).
 */
export function requirements(recipe: Recipe): Requirements {
  const steps = new Map(recipe.steps.map((s) => [s.makes, s]));
  const onHand = new Map(recipe.items.map((i) => [i.id, i.onHand ?? 0]));
  const running = new Map<string, number>();
  // Only jobs already in progress count: a job not yet started will use a work order like any other.
  for (const m of recipe.machines) if (m.running?.left !== undefined) running.set(m.running.makes, (running.get(m.running.makes) ?? 0) + 1);

  const gross = new Map<string, number>([[recipe.deliver.item, recipe.deliver.quantity - (recipe.deliver.done ?? 0)]]);
  const make: Record<string, number> = {};

  // Net each made item only once all its users have added their demand: walk from the top down.
  for (const item of topDown(recipe)) {
    const step = steps.get(item);
    if (!step) continue;
    const already = item === recipe.deliver.item ? 0 : (onHand.get(item) ?? 0);
    const net = Math.max(0, Math.ceil((gross.get(item) ?? 0) - already - (running.get(item) ?? 0) - 1e-9));
    make[item] = net;
    for (const [input, qty] of Object.entries(step.uses ?? {})) gross.set(input, (gross.get(input) ?? 0) + net * qty);
  }

  const buy: Requirements['buy'] = {};
  for (const item of recipe.items) {
    if (steps.has(item.id) || item.id === recipe.deliver.item) continue;
    const need = gross.get(item.id) ?? 0;
    const have = item.onHand ?? 0;
    buy[item.id] = { need, onHand: have, short: Math.max(0, need - have) };
  }
  return { make, buy };
}

/** Made items ordered so every item comes after everything that uses it. */
function topDown(recipe: Recipe): string[] {
  const users = new Map<string, string[]>();
  for (const s of recipe.steps) for (const input of Object.keys(s.uses ?? {})) users.set(input, [...(users.get(input) ?? []), s.makes]);
  const order: string[] = [];
  const placed = new Set<string>();
  const visit = (item: string, path: Set<string>) => {
    if (placed.has(item)) return;
    if (path.has(item)) throw new Error(`The recipe goes round in a circle at "${item}"`);
    path.add(item);
    for (const user of users.get(item) ?? []) visit(user, path);
    path.delete(item);
    placed.add(item);
    order.push(item);
  };
  for (const s of recipe.steps) visit(s.makes, new Set());
  return order;
}
