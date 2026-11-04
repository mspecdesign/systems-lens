import { resolve } from './defs';
import { netRates } from './forecast';
import { availability, indexLinks } from './graph';
import { getGrouping, membersOf } from './groups';
import { outcomeMeasures } from './outcome';
import type { Model, World } from './types';

/** Something that holds throughput down: a process or a flow, and why it can't do more. */
export interface Constraint {
  element: { kind: 'process'; nodeId: string; process: string } | { kind: 'flow'; linkId: string };
  /** Units (or cycles) per second it's doing now. */
  rate: number;
  /** The most it can do now. */
  capacity: number;
  /** `at-capacity`: running flat out. `stopped`: its node is down. `closed` / `throttled`: a flow cut by an influence. */
  reason: 'at-capacity' | 'stopped' | 'closed' | 'throttled';
}

export interface Bottleneck {
  /** False if the outcome isn't capacity-limited right now: there's spare capacity all the way through. */
  limited: boolean;
  constraints: Constraint[];
}

interface Edge {
  from: string;
  to: string;
  capacity: number;
  flow: number;
  constraint: Constraint;
}

const SOURCE = '<source>';
const SINK = '<sink>';

/**
 * What limits a group's outcome: the theory-of-constraints question, answered as a minimum cut.
 * Every process (rate x availability) and flow (effective capacity) is a pipe with a capacity and a
 * current flow. Searching from the processes that create material through pipes with spare capacity,
 * the pipes that can't be passed, and that lead on towards the outcome, are the constraint.
 *
 * Buffers are not counted as supply, so this is the sustainable view: a stockpile can lift output
 * for a while, but it isn't what sets throughput. Reads last tick's rates, so ask it in a settled
 * state, not mid-transient.
 */
export function bottleneck(world: World, model: Model, groupingId: string, groupId: string): Bottleneck {
  model = resolve(world, model); // the world's own definitions count too
  const members = membersOf(world, getGrouping(world, groupingId), groupId);
  const measures = outcomeMeasures(world, model, groupingId, groupId);
  if (measures.length === 0) return { limited: false, constraints: [] }; // no outcome, nothing to limit
  const activityOutcome = new Set(measures.flatMap((m) => ('activity' in m ? [m.activity] : [])));
  const outflowOutcome = new Set(measures.flatMap((m) => ('outflow' in m ? [m.outflow] : [])));
  const inflowOutcome = new Set(measures.flatMap((m) => ('inflow' in m ? [m.inflow] : [])));
  const index = indexLinks(world);
  const rates = netRates(world, model);
  const at = (nodeId: string, q: string) => `${nodeId}|${q}`;
  const edges: Edge[] = [];

  for (const node of world.nodes) {
    if (node.fogged) continue;
    for (const p of model.types?.[node.type]?.processes ?? []) {
      const avail = availability(node);
      const capacity = Math.max(0, (node.effective[p.rate] ?? 0) * avail);
      const constraint: Constraint = {
        element: { kind: 'process', nodeId: node.id, process: p.id },
        rate: node.activity[p.id] ?? 0,
        capacity,
        reason: avail <= 0 ? 'stopped' : 'at-capacity',
      };
      const inputs = Object.keys(p.inputs ?? {}).filter((q) => (p.inputs?.[q] ?? 0) > 0);
      const outputs = Object.keys(p.outputs ?? {}).filter((q) => (p.outputs?.[q] ?? 0) > 0);
      const isOutcome = members.has(node.id) && activityOutcome.has(p.id);
      const tails = inputs.length > 0 ? inputs.map((q) => at(node.id, q)) : [SOURCE];
      // Output piling up in the node's own stock isn't getting anywhere, so it doesn't count as
      // using capacity: a source filling its own stockpile behind a closed road isn't the constraint.
      const heads = [
        ...outputs.map((q) => {
          const piling = Math.max(0, rates.get(node.id)?.[q] ?? 0) / (p.outputs?.[q] ?? 1);
          return { to: at(node.id, q), flow: Math.max(0, constraint.rate - piling) };
        }),
        ...(isOutcome ? [{ to: SINK, flow: constraint.rate }] : []),
      ];
      for (const from of tails) {
        for (const { to, flow } of heads) edges.push({ from, to, capacity, flow, constraint });
      }
    }
  }

  for (const link of index.carrying) {
    const from = index.byId.get(link.from)!;
    const capacity = Math.max(0, link.effectiveCapacity * availability(from));
    const reason: Constraint['reason'] =
      availability(from) <= 0 ? 'stopped' : link.effectiveCapacity <= 0 ? 'closed' : link.effectiveCapacity < link.capacity ? 'throttled' : 'at-capacity';
    const constraint: Constraint = { element: { kind: 'flow', linkId: link.id }, rate: link.rate, capacity, reason };
    const crossesOut = members.has(link.from) && !members.has(link.to) && outflowOutcome.has(link.quantity);
    const crossesIn = members.has(link.to) && !members.has(link.from) && inflowOutcome.has(link.quantity);
    const to = crossesOut || crossesIn ? SINK : at(link.to, link.quantity);
    edges.push({ from: at(link.from, link.quantity), to, capacity, flow: link.rate, constraint });
  }

  const reached = search(
    SOURCE,
    edges,
    (e) => (e.capacity - e.flow > Math.max(1e-9, 1e-6 * e.capacity) ? [e.to] : []),
    (e) => (e.flow > 1e-9 ? [e.from] : []),
  );
  if (reached.has(SINK)) return { limited: false, constraints: [] };

  // Only pipes that lead on to the outcome count; a dead end (wear, cost) is never a constraint.
  const leadsOn = reverseReach(SINK, edges);
  const seen = new Set<string>();
  const constraints: Constraint[] = [];
  for (const e of edges) {
    if (!reached.has(e.from) || reached.has(e.to) || !leadsOn.has(e.to)) continue;
    const key = e.constraint.element.kind === 'flow' ? e.constraint.element.linkId : `${e.constraint.element.nodeId}:${e.constraint.element.process}`;
    if (seen.has(key)) continue;
    seen.add(key);
    constraints.push(e.constraint);
  }
  return { limited: true, constraints };
}

/** Residual search: forward through spare capacity, backward through existing flow (which could be rerouted). */
function search(start: string, edges: Edge[], forward: (e: Edge) => string[], backward: (e: Edge) => string[]): Set<string> {
  const reached = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const at = queue.shift()!;
    for (const e of edges) {
      const next = e.from === at ? forward(e) : e.to === at ? backward(e) : [];
      for (const n of next) {
        if (!reached.has(n)) {
          reached.add(n);
          queue.push(n);
        }
      }
    }
  }
  return reached;
}

/** Everything that can reach `end` along the structure, regardless of spare capacity. */
function reverseReach(end: string, edges: Edge[]): Set<string> {
  const reached = new Set([end]);
  const queue = [end];
  while (queue.length > 0) {
    const at = queue.shift()!;
    for (const e of edges) {
      if (e.to === at && !reached.has(e.from)) {
        reached.add(e.from);
        queue.push(e.from);
      }
    }
  }
  return reached;
}
