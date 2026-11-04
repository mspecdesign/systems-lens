import { bottleneck, type Constraint } from './bottleneck';
import { forecast, type Foresight } from './forecast';
import { getGrouping, membersOf } from './groups';
import { applyInput, type NodePatch } from './inputs';
import { measureValue, outcomeMeasures } from './outcome';
import { step } from './tick';
import { trace, type Crumb } from './trace';
import type { Measure, Model, World } from './types';

export interface ReachOptions {
  /** How far ahead to look, in seconds. Default 24 h. */
  horizon?: number;
  /** Tick size for the look-ahead. Default 1 s. */
  dt?: number;
  /** A measure has dropped when it falls this fraction below where it would otherwise be. Default 0.1. */
  tolerance?: number;
}

/** How one foreseen issue reaches a group's outcome. */
export interface Reach {
  item: Foresight;
  /** False if the issue can't be made to happen in a simulation (e.g. a threshold on a non-stock signal). */
  forced: boolean;
  /** Seconds the buffers hold once the issue happens, before the outcome drops. Absent: doesn't reach within the horizon. */
  cover?: number;
  /** Seconds from now until the outcome drops: when the issue happens plus cover. Absent if either is unknown. */
  impact?: number;
  /** The measure that dropped first. */
  measure?: Measure;
}

/** What actually happens next, everything playing out together. */
export interface Lookahead {
  /** Seconds from now until the outcome drops. Absent: it holds for the whole horizon. */
  at?: number;
  measure?: Measure;
  /** Every strained or stopped member at that moment, with its trail. Empty means nothing failed: a shortfall, not a breakdown. */
  trails: { nodeId: string; trail: Crumb[] }[];
  /** What holds the outcome down at that moment: the answer when there are no trails. */
  constraints: Constraint[];
  /** The world at that moment, to explore. */
  world?: World;
}

/**
 * Isolation: for each issue in the group's foresight, copy the world, make the issue happen now,
 * run the real tick, and time how long until the group's outcome drops compared with the same
 * run without the issue. That time is the cover the buffers give. Sorted by impact, soonest first.
 */
export function reach(world: World, model: Model, groupingId: string, groupId: string, options: ReachOptions = {}): Reach[] {
  const { horizon = 24 * 3600, dt = 1, tolerance = 0.1 } = options;
  const members = membersOf(world, getGrouping(world, groupingId), groupId);
  const measures = outcomeMeasures(world, model, groupingId, groupId);
  const steps = Math.ceil(horizon / dt);
  const values = (w: World) => measures.map((m) => measureValue(w, model, members, m));

  // The run without any forced issue, to compare against step by step.
  const baseline: number[][] = [];
  let w = world;
  for (let i = 0; i < steps; i++) {
    w = step(w, dt, model).world;
    baseline.push(values(w));
  }

  const items = forecast(world, model).filter((f) => members.has(f.kind === 'stock' ? f.nodeId : sourceOf(world, f)));
  const results = items.map((item): Reach => {
    const forced = force(world, item);
    if (!forced) return { item, forced: false };

    let run = forced;
    for (let i = 0; i < steps; i++) {
      run = step(run, dt, model).world;
      const now = values(run);
      const dropped = now.findIndex((v, k) => v < (1 - tolerance) * baseline[i]![k]!);
      if (dropped >= 0) {
        const cover = (i + 1) * dt;
        return {
          item,
          forced: true,
          cover,
          ...(item.eta !== undefined ? { impact: item.eta + cover } : {}),
          measure: measures[dropped]!,
        };
      }
    }
    return { item, forced: true };
  });

  return results.sort((a, b) => (a.impact ?? Infinity) - (b.impact ?? Infinity) || (a.cover ?? Infinity) - (b.cover ?? Infinity));
}

/**
 * Forward look: run the world as it is and find the first moment the group's outcome drops below
 * where it is now. At that moment, trace every strained or stopped member, so contributing causes
 * that accumulate are all visible together.
 */
export function lookahead(world: World, model: Model, groupingId: string, groupId: string, options: ReachOptions = {}): Lookahead {
  const { horizon = 24 * 3600, dt = 1, tolerance = 0.1 } = options;
  const members = membersOf(world, getGrouping(world, groupingId), groupId);
  const measures = outcomeMeasures(world, model, groupingId, groupId);
  const start = measures.map((m) => measureValue(world, model, members, m));

  let w = world;
  for (let i = 0; i < Math.ceil(horizon / dt); i++) {
    w = step(w, dt, model).world;
    const dropped = measures.findIndex((m, k) => measureValue(w, model, members, m) < (1 - tolerance) * start[k]!);
    if (dropped < 0) continue;
    const current = w;
    const trails = current.nodes
      .filter((n) => members.has(n.id) && (n.status === 'strained' || n.status === 'failed'))
      .map((n) => ({ nodeId: n.id, trail: trace(current, model, n.id) }));
    const { constraints } = bottleneck(current, model, groupingId, groupId);
    return { at: (i + 1) * dt, measure: measures[dropped]!, trails, constraints, world: current };
  }
  return { trails: [], constraints: [] };
}

/** The node an issue lives on: a stock's node, or the node a threshold influence reads. */
function sourceOf(world: World, item: Foresight): string {
  if (item.kind === 'stock') return item.nodeId;
  return world.links.find((l) => l.id === item.linkId)?.from ?? item.target;
}

/** A copy of the world with the issue made to happen now, or undefined if it can't be. */
function force(world: World, item: Foresight): World | undefined {
  if (item.kind === 'stock') {
    const node = world.nodes.find((n) => n.id === item.nodeId)!;
    const level = item.towards === 'empty' ? 0 : node.limits[item.quantity]!;
    return patch(world, item.nodeId, { stocks: { [item.quantity]: level } });
  }
  const link = world.links.find((l) => l.id === item.linkId);
  if (!link || link.kind !== 'influence' || !('stock' in link.read)) return undefined;
  const rising = item.value < item.at;
  return patch(world, link.from, { stocks: { [link.read.stock]: rising ? item.at : item.at - 1e-6 } });
}

function patch(world: World, nodeId: string, p: NodePatch): World {
  return applyInput(world, { type: 'patch', nodeId, patch: p });
}
