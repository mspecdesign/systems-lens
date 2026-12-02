import { resolve, present } from './defs';
import { EPSILON, sum } from './graph';
import { applyInput } from './inputs';
import { step, type TimedInput } from './tick';
import type { Model, Node, World } from './types';

/**
 * Time in state: run the real tick forward and add up how long each node spends in each state.
 * A node with a job is `running`, `held` (paused at a hold point for its attendant), `unload`
 * (finished, waiting for its attendant) or `waiting:<quantity>` (can't start for want of it).
 * A node with processes is `active` or `inactive`; a node with a schedule is `present` or `absent`.
 * A node can be in one of each at once. This is the job-shop answer to "where does the time go?",
 * where a straight-line bottleneck can't see lumpy jobs, holds and schedules.
 */
export interface TimeInState {
  /** Seconds, by node, by state. */
  nodes: Record<string, Record<string, number>>;
  /** How long it ran (less than the horizon if `until` held first). */
  time: number;
  world: World;
}

export function timeInState(
  world: World,
  model: Model,
  options: { horizon: number; dt?: number; inputs?: TimedInput[]; until?: (w: World) => boolean },
): TimeInState {
  const { horizon, dt = 60 } = options;
  const pending = [...(options.inputs ?? [])].sort((a, b) => a.at - b.at);
  const nodes: Record<string, Record<string, number>> = {};
  const add = (id: string, state: string) => {
    const n = (nodes[id] ??= {});
    n[state] = (n[state] ?? 0) + dt;
  };
  let current = world;
  while (current.time - world.time < horizon) {
    while (pending.length > 0 && pending[0]!.at <= current.time) current = applyInput(current, pending.shift()!.input);
    if (options.until?.(current)) break;
    const resolved = resolve(current, model);
    // Jobs and schedules as the interval starts; activity as the tick reports it for the interval.
    for (const node of current.nodes) {
      const job = jobState(node, resolved);
      if (job) add(node.id, job);
      if (node.schedule) add(node.id, present(current, node, current.time) ? 'present' : 'absent');
    }
    const next = step(current, dt, model).world;
    for (const node of next.nodes) {
      if (resolved.types?.[node.type]?.processes?.length) add(node.id, sum(node.activity) > EPSILON ? 'active' : 'inactive');
    }
    current = next;
  }
  return { nodes, time: current.time - world.time, world: current };
}

function jobState(node: Node, model: Model): string | undefined {
  const t = node.task;
  if (!t) return undefined;
  if (t.started === false) {
    const short = Object.entries(model.tasks?.[t.kind]?.consume ?? {}).find(([q, n]) => (node.stocks[q] ?? 0) < n - 1e-9);
    return short ? `waiting:${short[0]}` : 'waiting';
  }
  if (t.waiting === 'attendant') return t.remaining > 0 ? 'held' : 'unload';
  return 'running';
}
