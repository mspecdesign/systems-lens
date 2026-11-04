import { present, resolve } from './defs';
import { availability, indexLinks } from './graph';
import { applyInfluences } from './influence';
import { applyInput, type Input } from './inputs';
import { nextRandom } from './rng';
import { consumedBy, deriveStatus, perishables } from './status';
import type { Model, RuleContext, World, WorldEvent } from './types';
import { cloneWorld } from './world';

export interface StepResult {
  world: World;
  events: WorldEvent[];
}

/** An input scheduled for a moment in world time. Applied at the first tick boundary at or after `at`. */
export interface TimedInput {
  at: number;
  input: Input;
}

/**
 * Advance the world by `dt` seconds. Pure: the input world is not modified.
 * Order: task timers, influences, processes, flows, model update, status derivation.
 */
export function step(world: World, dt: number, base: Model): StepResult {
  if (!(dt > 0)) throw new Error(`dt must be positive, got ${dt}`);
  const model = resolve(world, base);

  const next = cloneWorld(world);
  const events: WorldEvent[] = [];
  const end = world.time + dt;
  const ctx: RuleContext = {
    rng: () => {
      const [value, state] = nextRandom(next.rng);
      next.rng = state;
      return value;
    },
    emit: (event) => events.push({ time: end, ...event }),
  };

  runTasks(next, dt, model, ctx);
  applyInfluences(next, dt);

  // Units move one step per tick: processes and flows draw only on what was held when the tick began.
  const available = new Map(next.nodes.map((n) => [n.id, { ...n.stocks }]));
  runProcesses(next, dt, model, available);
  moveFlows(next, dt, end, available);

  model.update?.(next, dt, ctx);
  next.time = end;

  const index = indexLinks(next);
  const perishable = perishables(model);
  for (const node of next.nodes) {
    const status = deriveStatus(node, index, perishable, consumedBy(node, model));
    if (status !== node.status) {
      ctx.emit({ kind: 'status', nodeId: node.id, from: node.status, to: status });
      node.status = status;
    }
  }

  return { world: next, events };
}

export function tick(world: World, dt: number, model: Model): World {
  return step(world, dt, model).world;
}

/**
 * Offline progress: run the tick repeatedly and collect the event log. Scheduled inputs
 * (feeds, standing orders, a replayed session) are applied at tick boundaries.
 */
export function advance(
  world: World,
  seconds: number,
  model: Model,
  options: { dt?: number; inputs?: TimedInput[] } = {},
): StepResult {
  const dt = options.dt ?? 1;
  const pending = [...(options.inputs ?? [])].sort((a, b) => a.at - b.at);
  const events: WorldEvent[] = [];
  let current = world;

  const applyDue = () => {
    while (pending.length > 0 && pending[0]!.at <= current.time) {
      current = applyInput(current, pending.shift()!.input);
    }
  };
  const run = (size: number) => {
    applyDue();
    const result = step(current, size, model);
    current = result.world;
    events.push(...result.events);
  };

  const whole = Math.floor(seconds / dt);
  for (let i = 0; i < whole; i++) run(dt);
  const rest = seconds - whole * dt;
  if (rest > 0) run(rest);
  applyDue();

  return { world: current, events };
}

/**
 * Advance every node's job. A job that hasn't started waits for what its kind consumes; a running
 * job counts down, pausing at hold points until its attendant is present; a finished job applies its
 * effects, then (if it has an attendant) waits to be unloaded, and (if it repeats) starts again.
 */
/**
 * Run the world forward until `done` holds (or the horizon passes): "when will the order be finished?".
 * Answered by the real tick, so lumpy jobs, hold points and schedules all count. `at` is seconds from
 * now, absent if it doesn't happen within the horizon.
 */
export function until(
  world: World,
  model: Model,
  done: (w: World) => boolean,
  options: { horizon?: number; dt?: number; inputs?: TimedInput[] } = {},
): { world: World; at?: number } {
  const { horizon = 90 * 86400, dt = 60 } = options;
  // Scheduled inputs (a delivery landing, a job change) apply at the first tick boundary at or after `at`, in world time, as in `advance`.
  const pending = [...(options.inputs ?? [])].sort((a, b) => a.at - b.at);
  let current = world;
  while (current.time - world.time < horizon) {
    while (pending.length > 0 && pending[0]!.at <= current.time) current = applyInput(current, pending.shift()!.input);
    if (done(current)) return { world: current, at: current.time - world.time };
    current = step(current, dt, model).world;
  }
  return done(current) ? { world: current, at: current.time - world.time } : { world: current };
}

function runTasks(world: World, dt: number, model: Model, ctx: RuleContext): void {
  for (const node of world.nodes) {
    const task = node.task;
    if (!task) continue;
    const effect = model.tasks?.[task.kind];
    const attendant = task.attend === undefined ? undefined : world.nodes.find((n) => n.id === task.attend);
    const attended = () => present(world, attendant, world.time);

    if (task.waiting === 'attendant') {
      if (!attended()) continue;
      delete task.waiting;
      if (task.remaining <= 0) {
        // Unloaded. Start again, or clear the machine.
        if (task.repeat) Object.assign(task, { remaining: task.duration, started: false });
        else node.task = null;
      }
    }
    const current = node.task;
    if (!current) continue;

    if (current.started === false) {
      const needs = Object.entries(effect?.consume ?? {});
      if (!needs.every(([q, amount]) => (node.stocks[q] ?? 0) >= amount - 1e-9)) continue;
      for (const [q, amount] of needs) node.stocks[q] = (node.stocks[q] ?? 0) - amount;
      current.started = true;
    }
    if (current.remaining <= 0) continue;

    // Count down, stopping at the next hold point if someone has to attend to it.
    const elapsed = current.duration - current.remaining;
    const hold = current.attend === undefined ? undefined : current.holds?.find((h) => h > elapsed + 1e-9 && h < current.duration);
    if (hold !== undefined && elapsed + dt >= hold) {
      current.remaining = current.duration - hold;
      current.waiting = 'attendant';
      ctx.emit({ kind: 'task-hold', nodeId: node.id, message: current.kind });
      continue;
    }
    current.remaining = Math.max(0, current.remaining - dt);
    if (current.remaining > 0) continue;

    if (effect) {
      for (const [q, amount] of Object.entries(effect.produce ?? {})) node.stocks[q] = (node.stocks[q] ?? 0) + amount;
      Object.assign(node.stocks, effect.stocks);
      Object.assign(node.params, effect.params);
      if (effect.reveal) node.fogged = false;
    }
    model.completeTask?.(world, node, current, ctx);
    ctx.emit({ kind: 'task-complete', nodeId: node.id, message: current.kind });
    if (current.attend !== undefined) current.waiting = 'attendant';
    else if (current.repeat) Object.assign(current, { remaining: current.duration, started: false });
  }
}

/** Each process runs as many cycles as its rate, its inputs and its output limits allow. */
function runProcesses(world: World, dt: number, model: Model, available: Map<string, Record<string, number>>): void {
  for (const node of world.nodes) {
    node.activity = {};
    const processes = model.types?.[node.type]?.processes;
    // Nothing runs while its node is away (off shift, out of hours).
    if (!processes || node.fogged || availability(node) <= 0 || !present(world, node, world.time)) continue;
    const held = available.get(node.id)!;

    for (const process of processes) {
      let cycles = Math.max(0, (node.effective[process.rate] ?? 0) * availability(node) * dt);
      for (const [q, amount] of Object.entries(process.inputs ?? {})) {
        if (amount > 0) cycles = Math.min(cycles, (held[q] ?? 0) / amount);
      }
      for (const [q, amount] of Object.entries(process.outputs ?? {})) {
        const limit = node.limits[q];
        if (amount > 0 && limit !== undefined) {
          cycles = Math.min(cycles, Math.max(0, limit - (node.stocks[q] ?? 0)) / amount);
        }
      }
      cycles = Math.max(0, cycles);

      for (const [q, amount] of Object.entries(process.inputs ?? {})) {
        node.stocks[q] = (node.stocks[q] ?? 0) - amount * cycles;
        held[q] = (held[q] ?? 0) - amount * cycles;
      }
      for (const [q, amount] of Object.entries(process.outputs ?? {})) {
        node.stocks[q] = (node.stocks[q] ?? 0) + amount * cycles;
      }
      node.activity[process.id] = cycles / dt;
    }
  }
}

/**
 * Move quantities along flow links, in array order (which settles who wins when several
 * flows compete for one stock or one space). A stopped node sends nothing but keeps
 * accepting until full, which is how a stoppage backs up its upstream neighbours.
 * A delayed flow holds at most `capacity * delay` in transit (its base capacity: the size of the pipe).
 */
function moveFlows(world: World, dt: number, end: number, available: Map<string, Record<string, number>>): void {
  const { byId, carrying } = indexLinks(world);
  for (const link of world.links) {
    if (link.kind === 'flow') {
      link.rate = 0;
      link.delivered = 0;
    }
  }

  const headroom = (nodeId: string, q: string) => {
    const node = byId.get(nodeId)!;
    const limit = node.limits[q];
    return limit === undefined ? Infinity : Math.max(0, limit - (node.stocks[q] ?? 0));
  };
  const receive = (nodeId: string, q: string, amount: number) => {
    const node = byId.get(nodeId)!;
    node.stocks[q] = (node.stocks[q] ?? 0) + amount;
  };

  // Arrivals first, so space freed downstream this tick is visible to them.
  for (const link of carrying) {
    let arrived = 0;
    for (const parcel of link.transit) {
      if (parcel.due > end) break;
      const amount = Math.min(parcel.amount, headroom(link.to, link.quantity));
      parcel.amount -= amount;
      arrived += amount;
      receive(link.to, link.quantity, amount);
    }
    link.transit = link.transit.filter((p) => p.amount > 0);
    link.delivered = arrived / dt;
  }

  for (const link of carrying) {
    const from = byId.get(link.from)!;
    const held = available.get(from.id)!;
    const inTransit = link.transit.reduce((total, p) => total + p.amount, 0);
    const room = link.delay > 0 ? Math.max(0, link.capacity * link.delay - inTransit) : headroom(link.to, link.quantity);
    const amount = Math.min(held[link.quantity] ?? 0, link.effectiveCapacity * availability(from) * dt, room);
    if (amount <= 0) continue;

    held[link.quantity] = (held[link.quantity] ?? 0) - amount;
    from.stocks[link.quantity] = (from.stocks[link.quantity] ?? 0) - amount;
    for (const [q, perUnit] of Object.entries(link.perUnit)) {
      from.stocks[q] = (from.stocks[q] ?? 0) + perUnit * amount;
    }
    link.rate = amount / dt;
    if (link.delay > 0) {
      // Due `delay` seconds after the tick it left in began.
      link.transit.push({ due: end - dt + link.delay, amount });
    } else {
      receive(link.to, link.quantity, amount);
      link.delivered += amount / dt;
    }
  }
}
