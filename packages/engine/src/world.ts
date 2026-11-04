import { indexLinks } from './graph';
import { applyInfluences } from './influence';
import { deriveStatus, perishables } from './status';
import type { Attr, Defs, Grouping, InfluenceLink, Link, Node, Read, Shape, Window, World } from './types';

export interface NodeSpec {
  id: string;
  type: string;
  stocks?: Record<string, number>;
  limits?: Record<string, number>;
  params?: Record<string, number>;
  schedule?: Window[];
  fogged?: boolean;
  attrs?: Record<string, Attr>;
}

export interface FlowSpec {
  kind: 'flow';
  id?: string;
  from: string;
  to: string;
  quantity: string;
  capacity: number;
  perUnit?: Record<string, number>;
  delay?: number;
}

export interface InfluenceSpec {
  kind: 'influence';
  id?: string;
  from: string;
  to: string;
  read: Read;
  write: string;
  shape: Shape;
  mode?: InfluenceLink['mode'];
  delay?: number;
}

export type LinkSpec = FlowSpec | InfluenceSpec;

export function createWorld(spec: {
  nodes: NodeSpec[];
  links: LinkSpec[];
  groupings?: Grouping[];
  defs?: Defs;
  /** Seconds into the week (0 = Monday 00:00) at world time 0. */
  clock?: number;
  seed: number;
}): World {
  const world: World = {
    time: 0,
    rng: spec.seed >>> 0,
    groupings: (spec.groupings ?? []).map(copyGrouping),
    ...(spec.defs ? { defs: copyDefs(spec.defs) } : {}),
    ...(spec.clock !== undefined ? { clock: spec.clock } : {}),
    nodes: spec.nodes.map(makeNode),
    links: spec.links.map(makeLink),
  };

  // One namespace, because an influence can target a node or a flow link by id.
  assertUnique([...world.nodes.map((n) => n.id), ...world.links.map((l) => l.id)]);

  applyInfluences(world);
  const index = indexLinks(world);
  const perishable = perishables(world.defs ?? {});
  for (const node of world.nodes) node.status = deriveStatus(node, index, perishable);
  return world;
}

/** A node from its spec, as it starts life: idle, no task, effective parameters equal to base. */
export function makeNode(n: NodeSpec): Node {
  return {
    id: n.id,
    type: n.type,
    status: 'idle',
    stocks: { ...n.stocks },
    limits: { ...n.limits },
    params: { ...n.params },
    effective: { ...n.params },
    activity: {},
    task: null,
    ...(n.schedule ? { schedule: n.schedule.map((w) => ({ ...w, days: [...w.days] })) } : {}),
    fogged: n.fogged ?? false,
    attrs: { ...n.attrs },
  };
}

/** A link from its spec, nothing yet carried or perceived. */
export function makeLink(l: LinkSpec): Link {
  return l.kind === 'flow'
    ? {
        kind: 'flow',
        id: l.id ?? `${l.from}->${l.to}`,
        from: l.from,
        to: l.to,
        quantity: l.quantity,
        capacity: l.capacity,
        effectiveCapacity: l.capacity,
        perUnit: { ...l.perUnit },
        delay: l.delay ?? 0,
        transit: [],
        rate: 0,
        delivered: 0,
      }
    : {
        kind: 'influence',
        id: l.id ?? `${l.from}~>${l.to}.${l.write}`,
        from: l.from,
        to: l.to,
        read: { ...l.read },
        write: l.write,
        shape: copyShape(l.shape),
        mode: l.mode ?? 'add',
        delay: l.delay ?? 0,
        perceived: 0,
      };
}

export function getNode(world: World, id: string): Node {
  const node = world.nodes.find((n) => n.id === id);
  if (!node) throw new Error(`No node ${id}`);
  return node;
}

export function getLink(world: World, id: string): Link {
  const link = world.links.find((l) => l.id === id);
  if (!link) throw new Error(`No link ${id}`);
  return link;
}

/** Deep copy. State is plain data, so this is all a copy needs. */
export function cloneWorld(world: World): World {
  return {
    time: world.time,
    rng: world.rng,
    nodes: world.nodes.map((n) => ({
      ...n,
      stocks: { ...n.stocks },
      limits: { ...n.limits },
      params: { ...n.params },
      effective: { ...n.effective },
      activity: { ...n.activity },
      task: n.task && { ...n.task, ...(n.task.holds ? { holds: [...n.task.holds] } : {}) },
      attrs: { ...n.attrs },
    })),
    // Read, shape and perUnit are never mutated after creation, so they can be shared.
    links: world.links.map((l) => (l.kind === 'flow' ? { ...l, transit: l.transit.map((p) => ({ ...p })) } : { ...l })),
    groupings: world.groupings.map(copyGrouping),
    // Definitions never change inside a tick (only a `define` input replaces them), so they can be shared.
    ...(world.defs ? { defs: world.defs } : {}),
    ...(world.clock !== undefined ? { clock: world.clock } : {}),
  };
}

export function copyGrouping(g: Grouping): Grouping {
  return {
    ...g,
    groups: g.groups.map((group) => ({ ...group })),
    members: { ...g.members },
    ...(g.combine ? { combine: { ...g.combine } } : {}),
    ...(g.outcomes ? { outcomes: { ...g.outcomes } } : {}),
  };
}

function copyShape(shape: Shape): Shape {
  return shape.type === 'curve' ? { type: 'curve', points: shape.points.map(([x, y]) => [x, y]) } : { ...shape };
}

function assertUnique(ids: string[]): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`Duplicate id ${id}`);
    seen.add(id);
  }
}

/** Definitions are plain data; a JSON round trip is the simplest faithful copy. */
export function copyDefs(d: Defs): Defs {
  return JSON.parse(JSON.stringify(d)) as Defs;
}
