import { resolve } from './defs';
import { forecast, netRates, type Foresight } from './forecast';
import { indexLinks } from './graph';
import { originNode, trace, type Crumb } from './trace';
import type { Combine, Grouping, Link, Model, Status, World } from './types';

/**
 * Most to least in need of attention, for a group's worst status. Fogged is last: a part not yet
 * modelled asks nothing of you (model it, or leave it), so it never outranks a healthy member.
 */
export const STATUS_SEVERITY: Status[] = ['failed', 'strained', 'done', 'idle', 'working', 'ok', 'fogged'];

export interface GroupSummary {
  id: string;
  parent?: string;
  /** Direct child groups. */
  children: string[];
  /** Every node inside, at any depth. */
  members: string[];
  /** Members' stocks, combined by this view's rules. Hidden quantities are left out. */
  stocks: Record<string, number>;
  /** Links crossing the boundary, in and out. Flows and influences both. */
  inbound: string[];
  outbound: string[];
  /** What the group does, seen from outside. */
  outcome: {
    /** Units per second arriving over inbound flows, by quantity. */
    in: Record<string, number>;
    /** Units per second leaving over outbound flows, by quantity. */
    out: Record<string, number>;
    /** Net rate of change of the members' stocks, combined by this view's rules. */
    net: Record<string, number>;
  };
  condition: {
    worst: Status;
    counts: Partial<Record<Status, number>>;
  };
  /** Forecast items that belong to members, soonest first. */
  foresight: Foresight[];
  /** Strain creeping in from outside: boundary flows whose trail leads to an origin outside the group. */
  external: { linkId: string; trail: Crumb[] }[];
}

export function getGrouping(world: World, id: string): Grouping {
  const grouping = world.groupings.find((g) => g.id === id);
  if (!grouping) throw new Error(`No grouping ${id}`);
  return grouping;
}

/** Group ids from the top level down to the node's own group. Empty if the node is ungrouped. */
export function ancestry(grouping: Grouping, nodeId: string): string[] {
  const parents = new Map(grouping.groups.map((g) => [g.id, g.parent]));
  const chain: string[] = [];
  let at = grouping.members[nodeId];
  while (at !== undefined && !chain.includes(at)) {
    chain.unshift(at);
    at = parents.get(at);
  }
  return chain;
}

/** Every node inside a group, at any depth. */
export function membersOf(world: World, grouping: Grouping, groupId: string): Set<string> {
  if (!grouping.groups.some((g) => g.id === groupId)) throw new Error(`No group ${groupId} in ${grouping.id}`);
  return new Set(world.nodes.filter((n) => ancestry(grouping, n.id).includes(groupId)).map((n) => n.id));
}

export function combine(values: number[], rule: Combine): number | undefined {
  if (rule === 'hide' || values.length === 0) return undefined;
  switch (rule) {
    case 'sum':
      return values.reduce((a, b) => a + b, 0);
    case 'max':
      return Math.max(...values);
    case 'min':
      return Math.min(...values);
    case 'mean':
      return values.reduce((a, b) => a + b, 0) / values.length;
  }
}

/**
 * Describe every group in a grouping as if it were a single node: combined stocks, boundary links,
 * outcome, condition and foresight. A pure lens over state; nothing here touches the tick.
 */
export function summarise(world: World, model: Model, groupingId: string): Map<string, GroupSummary> {
  model = resolve(world, model); // the world's own definitions count too
  const grouping = getGrouping(world, groupingId);
  const index = indexLinks(world);
  const rates = netRates(world, model);
  const ahead = forecast(world, model);
  const ruleFor = (q: string): Combine => grouping.combine?.[q] ?? model.quantities?.[q]?.combine ?? 'sum';

  const inside = new Map<string, Set<string>>(grouping.groups.map((g) => [g.id, new Set()]));
  for (const node of world.nodes) {
    for (const groupId of ancestry(grouping, node.id)) inside.get(groupId)?.add(node.id);
  }

  const summaries = new Map<string, GroupSummary>();
  for (const group of grouping.groups) {
    const members = inside.get(group.id)!;
    const nodes = world.nodes.filter((n) => members.has(n.id));

    const collect = (per: (nodeId: string) => Record<string, number>) => {
      const values = new Map<string, number[]>();
      for (const n of nodes) {
        for (const [q, v] of Object.entries(per(n.id))) {
          if (!values.has(q)) values.set(q, []);
          values.get(q)!.push(v);
        }
      }
      const combined: Record<string, number> = {};
      for (const [q, vs] of values) {
        const value = combine(vs, ruleFor(q));
        if (value !== undefined) combined[q] = value;
      }
      return combined;
    };

    const inbound: string[] = [];
    const outbound: string[] = [];
    const flowIn: Record<string, number> = {};
    const flowOut: Record<string, number> = {};
    for (const link of [...index.carrying, ...index.influences]) {
      const fromInside = members.has(link.from);
      const toInside = members.has(reaches(link, index.flowsById));
      if (fromInside === toInside) continue;
      (toInside ? inbound : outbound).push(link.id);
      if (link.kind === 'flow') {
        if (toInside) flowIn[link.quantity] = (flowIn[link.quantity] ?? 0) + link.delivered;
        else flowOut[link.quantity] = (flowOut[link.quantity] ?? 0) + link.rate;
      }
    }

    const external: GroupSummary['external'] = [];
    for (const linkId of [...inbound, ...outbound]) {
      if (!index.flowsById.has(linkId)) continue;
      const trail = trace(world, model, linkId);
      const source = originNode(world, trail);
      if (source !== undefined && !members.has(source)) external.push({ linkId, trail });
    }

    const counts: Partial<Record<Status, number>> = {};
    for (const n of nodes) counts[n.status] = (counts[n.status] ?? 0) + 1;
    const worst = STATUS_SEVERITY.find((s) => counts[s]) ?? 'idle';

    summaries.set(group.id, {
      id: group.id,
      ...(group.parent !== undefined ? { parent: group.parent } : {}),
      children: grouping.groups.filter((g) => g.parent === group.id).map((g) => g.id),
      members: nodes.map((n) => n.id),
      stocks: collect((id) => world.nodes.find((n) => n.id === id)!.stocks),
      inbound,
      outbound,
      outcome: { in: flowIn, out: flowOut, net: collect((id) => rates.get(id) ?? {}) },
      condition: { worst, counts },
      foresight: ahead.filter((f) => members.has(f.kind === 'stock' ? f.nodeId : reachesId(f.target, index.flowsById))),
      external,
    });
  }
  return summaries;
}

export interface ViewItem {
  kind: 'node' | 'group';
  id: string;
}

/** One line in the collapsed view: every link between two visible items, of one kind (and quantity), merged. */
export interface ViewEdge {
  from: string;
  to: string;
  kind: 'flow' | 'influence';
  quantity?: string;
  links: string[];
  /** Units per second, summed over the merged flows. */
  rate: number;
}

/**
 * What's visible at a zoom level: groups not in `open` are shown collapsed (as one item standing for
 * everything inside); open groups show their contents. Links are rerouted to the visible items at
 * each end; links inside a collapsed group disappear into it.
 */
export function viewGraph(world: World, groupingId: string, open: string[] = []): { items: ViewItem[]; edges: ViewEdge[] } {
  const grouping = getGrouping(world, groupingId);
  const index = indexLinks(world);
  const isOpen = new Set(open);

  const shownAs = new Map<string, ViewItem>();
  for (const node of world.nodes) {
    const closed = ancestry(grouping, node.id).find((g) => !isOpen.has(g));
    shownAs.set(node.id, closed === undefined ? { kind: 'node', id: node.id } : { kind: 'group', id: closed });
  }

  const items: ViewItem[] = [];
  const seen = new Set<string>();
  for (const item of shownAs.values()) {
    const key = `${item.kind}:${item.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      items.push(item);
    }
  }

  const edges = new Map<string, ViewEdge>();
  for (const link of [...index.carrying, ...index.influences]) {
    const from = shownAs.get(link.from)!.id;
    const to = shownAs.get(reaches(link, index.flowsById))!.id;
    if (from === to) continue;
    const quantity = link.kind === 'flow' ? link.quantity : undefined;
    const key = `${from}|${to}|${link.kind}|${quantity ?? ''}`;
    const edge = edges.get(key) ?? { from, to, kind: link.kind, ...(quantity ? { quantity } : {}), links: [], rate: 0 };
    edge.links.push(link.id);
    if (link.kind === 'flow') edge.rate += link.rate;
    edges.set(key, edge);
  }

  return { items, edges: [...edges.values()] };
}

/** The node a link acts on. An influence on a flow acts on that flow's destination. */
function reaches(link: Link, flowsById: Map<string, { to: string }>): string {
  return reachesId(link.to, flowsById);
}

function reachesId(target: string, flowsById: Map<string, { to: string }>): string {
  return flowsById.get(target)?.to ?? target;
}
