import { resolve } from './defs';
import { netRates } from './forecast';
import { indexLinks } from './graph';
import { getGrouping, membersOf } from './groups';
import type { Measure, Model, World } from './types';

/** What a view measures this group by: its own outcomes if set, else every quantity it sends across its boundary, else the processes at its end points. */
export function outcomeMeasures(world: World, model: Model, groupingId: string, groupId: string): Measure[] {
  model = resolve(world, model); // the world's own definitions count too
  const grouping = getGrouping(world, groupingId);
  const explicit = grouping.outcomes?.[groupId];
  if (explicit) return explicit;

  const members = membersOf(world, grouping, groupId);
  const index = indexLinks(world);
  const outflows = [
    ...new Set(index.carrying.filter((l) => members.has(l.from) && !members.has(l.to)).map((l) => l.quantity)),
  ];
  if (outflows.length > 0) return outflows.map((q) => ({ outflow: q }));

  // End points receive material and send none on. A node with no flows at all (a wear part, a
  // design setting) isn't an end point: its processes aren't what the group produces.
  const endpoints = world.nodes.filter((n) => members.has(n.id) && index.fedWith.has(n.id) && !index.feeding.has(n.id));
  const processes = endpoints.flatMap((n) => (model.types?.[n.type]?.processes ?? []).map((p) => p.id));
  return [...new Set(processes)].map((id) => ({ activity: id }));
}

export function measureValue(world: World, model: Model, members: Set<string>, m: Measure): number {
  model = resolve(world, model); // the world's own definitions count too
  if ('activity' in m) {
    return world.nodes.reduce((total, n) => total + (members.has(n.id) ? (n.activity[m.activity] ?? 0) : 0), 0);
  }
  if ('net' in m) {
    let total = 0;
    for (const [id, rates] of netRates(world, model)) if (members.has(id)) total += rates[m.net] ?? 0;
    return total;
  }
  let total = 0;
  for (const link of indexLinks(world).carrying) {
    if ('outflow' in m && link.quantity === m.outflow && members.has(link.from) && !members.has(link.to)) total += link.rate;
    if ('inflow' in m && link.quantity === m.inflow && members.has(link.to) && !members.has(link.from)) total += link.delivered;
  }
  return total;
}
