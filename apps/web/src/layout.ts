import type { World } from '@systems-lens/engine';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force';
import { LAYOUT } from './style';

export interface Point {
  x: number;
  y: number;
}
export type Positions = Record<string, Point>;

interface SimNode extends SimulationNodeDatum {
  id: string;
}

/**
 * The organic layout: a force-directed map that settles and then stays put. Positions are view
 * state, never engine state. Nodes that already have a position keep it; new ones (a refined
 * component, a revealed prospect) start beside a neighbour and the map settles around them.
 */
export function layout(world: World, previous: Positions): Positions {
  const ids = new Set(world.nodes.map((n) => n.id));
  const neighbours = new Map<string, string[]>();
  for (const l of world.links) {
    if (!ids.has(l.from) || !ids.has(l.to) || l.from === l.to) continue;
    neighbours.set(l.from, [...(neighbours.get(l.from) ?? []), l.to]);
    neighbours.set(l.to, [...(neighbours.get(l.to) ?? []), l.from]);
  }

  const step = depths(world, neighbours);
  const nodes: SimNode[] = world.nodes.map((n, i) => {
    const known = previous[n.id];
    if (known) return { id: n.id, x: known.x, y: known.y, fx: known.x, fy: known.y };
    const anchor = (neighbours.get(n.id) ?? []).map((id) => previous[id]).find((p) => p);
    // Deterministic spread, so the same world lays out the same way.
    const angle = i * 2.399963;
    if (anchor) return { id: n.id, x: anchor.x + 40 * Math.cos(angle), y: anchor.y + 40 * Math.sin(angle) };
    return { id: n.id, x: (step.get(n.id) ?? 0) * LAYOUT.columnSpacing, y: 60 * Math.sin(angle) };
  });

  const links = world.links
    .filter((l) => ids.has(l.from) && ids.has(l.to) && l.from !== l.to)
    .map((l) => ({ source: l.from, target: l.to, influence: l.kind === 'influence' }));

  const sim = forceSimulation(nodes)
    .force(
      'link',
      forceLink<SimNode, (typeof links)[number] & { source: string | SimNode; target: string | SimNode }>(links)
        .id((d) => d.id)
        .distance((l) => (l.influence ? LAYOUT.influenceDistance : LAYOUT.flowDistance))
        .strength((l) => (l.influence ? LAYOUT.influenceStrength : 0.7)),
    )
    .force('charge', forceManyBody().strength(LAYOUT.charge))
    .force('collide', forceCollide(LAYOUT.collide))
    // A gentle pull towards each node's step along the flow, so the map reads in order (dig on the
    // left, ship on the right) without losing its organic shape.
    .force('x', forceX<SimNode>((d) => (step.get(d.id) ?? 0) * LAYOUT.columnSpacing).strength(LAYOUT.flowPull))
    .force('y', forceY(0).strength(0.03))
    .stop();
  for (let i = 0; i < LAYOUT.settleTicks; i++) sim.tick();

  return Object.fromEntries(nodes.map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0 }]));
}

/**
 * Each node's step along the flows: the longest chain of flows leading into it, so every step sits
 * after everything that feeds it (assembly after the whole mid-plate chain, not beside the printers).
 * Nodes off the flow (a wear part, a person) take a neighbour's step.
 */
function depths(world: World, neighbours: Map<string, string[]>): Map<string, number> {
  // A person's time (perishable) doesn't set columns: they sit among the benches they work at.
  const perishable = new Set(Object.entries(world.defs?.quantities ?? {}).filter(([, q]) => q.perishable).map(([id]) => id));
  const flows = world.links.filter((l) => l.kind === 'flow' && l.capacity > 0 && l.from !== l.to && !perishable.has(l.quantity));
  const onFlow = new Set(flows.flatMap((l) => [l.from, l.to]));
  const depth = new Map<string, number>([...onFlow].map((id) => [id, 0]));
  // Longest path by repeated relaxation; capped so a loop of flows can't run forever.
  for (let pass = 0; pass < world.nodes.length; pass++) {
    let changed = false;
    for (const l of flows) {
      const next = depth.get(l.from)! + 1;
      if (next > depth.get(l.to)!) {
        depth.set(l.to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const n of world.nodes) {
    if (depth.has(n.id)) continue;
    const near = (neighbours.get(n.id) ?? []).map((id) => depth.get(id)).filter((d): d is number => d !== undefined);
    depth.set(n.id, near.length ? near.reduce((a, b) => a + b, 0) / near.length : 0);
  }
  return depth;
}

const KEY = 'systems-lens.layout.v1';

/** Saved layout, per world and grouping. Browser storage is a convenience: it may be unavailable. */
export function loadPositions(scope: string): Positions {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Positions>;
    return all[scope] ?? {};
  } catch {
    return {};
  }
}

export function savePositions(scope: string, positions: Positions): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Positions>;
    all[scope] = positions;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Not saved; the map still works.
  }
}
