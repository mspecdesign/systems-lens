import { indexLinks } from './graph';
import { shapePolarity } from './influence';
import type { Link, World } from './types';

export interface Loop {
  /** Link ids in order around the loop. */
  links: string[];
  /** Node ids in order; the loop returns to the first. */
  nodes: string[];
  /** Reinforcing (R) amplifies change, balancing (B) resists it. Unknown if any link's direction is mixed or flat. */
  polarity: 'reinforcing' | 'balancing' | 'unknown';
}

/**
 * Find the feedback loops in the current graph: elementary cycles through carrying flows and
 * influences that contain at least one influence. A ring of flows alone only circulates material;
 * it takes information to close a feedback loop. Flows count as positive (more upstream, more downstream).
 * An influence on a flow's capacity acts on that flow's destination.
 */
export function findLoops(world: World, max = 1000): Loop[] {
  const { carrying, influences, flowsById } = indexLinks(world);
  const links: Link[] = [...carrying, ...influences];
  const order = new Map(world.nodes.map((n, i) => [n.id, i]));
  const reaches = (link: Link) => flowsById.get(link.to)?.to ?? link.to;
  const outgoing = new Map<string, Link[]>();
  for (const link of links) {
    if (!outgoing.has(link.from)) outgoing.set(link.from, []);
    outgoing.get(link.from)!.push(link);
  }

  const loops: Loop[] = [];
  // Each cycle is found once, from its lowest-ordered node.
  for (const start of world.nodes) {
    const floor = order.get(start.id)!;
    const path: Link[] = [];
    const onPath = new Set<string>([start.id]);

    const walk = (at: string) => {
      for (const link of outgoing.get(at) ?? []) {
        if (loops.length >= max) return;
        const next = reaches(link);
        if (order.get(next)! < floor) continue;
        if (next === start.id) {
          const cycle = [...path, link];
          if (cycle.some((l) => l.kind === 'influence')) loops.push(describe(cycle));
        } else if (!onPath.has(next)) {
          path.push(link);
          onPath.add(next);
          walk(next);
          onPath.delete(next);
          path.pop();
        }
      }
    };
    walk(start.id);
  }
  return loops;
}

function describe(cycle: Link[]): Loop {
  let sign = 1;
  for (const link of cycle) sign *= link.kind === 'flow' ? 1 : shapePolarity(link.shape);
  return {
    links: cycle.map((l) => l.id),
    nodes: cycle.map((l) => l.from),
    polarity: sign === 0 ? 'unknown' : sign > 0 ? 'reinforcing' : 'balancing',
  };
}
