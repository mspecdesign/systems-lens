import { resolve } from './defs';
import { EPSILON, availability, indexLinks, type LinkIndex } from './graph';
import { evaluateShape } from './influence';
import { STRAIN_THRESHOLD, consumedBy, perishables } from './status';
import { AVAILABILITY, type Model, type Node, type Read, type World } from './types';

/**
 * One step of a breadcrumb trail.
 * - Node `full`: a stock backed up. Node `empty`: a stock starved. Node `stopped`: availability is 0.
 * - Link `flow`: the strain passes along this flow. Link `closed`: its capacity has been cut.
 * - Link `influence`: a signal from elsewhere is causing the next step.
 * - Node `level`: the level of a stock, read by an influence. Followed by "why so soon?" if it built faster than rated.
 * - Node `faster`: a stock building `factor` times faster than its rated (duty-only) rate.
 * - Node `reading`: a parameter's value, read by an influence; followed by whatever drives it, if modelled.
 * - Node `busy`: its job is still running (`value`: seconds left); nothing is wrong, it just isn't done.
 * - Node `held`: its job is paused at a hold point, followed by node `absent`: the person it's waiting for isn't there.
 * - Origins (the last step): `level` or `reading` with nothing further modelled, node `set` (stopped
 *   directly by an input), node `signal` (another kind of reading), link `set` (a flow's base capacity is 0).
 */
export interface Crumb {
  kind: 'node' | 'link';
  id: string;
  reason: 'full' | 'empty' | 'stopped' | 'flow' | 'closed' | 'influence' | 'level' | 'faster' | 'reading' | 'set' | 'signal' | 'held' | 'absent' | 'busy';
  quantity?: string;
  param?: string;
  value?: number;
  factor?: number;
}

/**
 * Follow strain back to where it started. From a backed-up stock the trail goes downstream to
 * whatever won't take it; from a starved stock it goes upstream to whatever isn't sending; from a
 * stopped node it follows the influence that stopped it. Returns the trail from `id` to the origin,
 * or an empty list if `id` isn't strained. Where several causes exist, the first in link order is followed.
 */
export function trace(world: World, model: Model, id: string): Crumb[] {
  model = resolve(world, model); // the world's own definitions count too
  const t = new Tracer(world, model);
  const node = t.index.byId.get(id);
  if (node) return t.fromNode(node);
  const link = t.index.flowsById.get(id);
  if (link) return t.fromFlow(link.id);
  if (world.links.some((l) => l.id === id)) return [];
  throw new Error(`No node or link ${id}`);
}

/** Where a trail ends: the last node or link in it. */
export function origin(trail: Crumb[]): Crumb | undefined {
  return trail[trail.length - 1];
}

/** The node where a trail starts its strain: the origin node, or the source end of an origin link. */
export function originNode(world: World, trail: Crumb[]): string | undefined {
  const last = origin(trail);
  if (!last) return undefined;
  return last.kind === 'node' ? last.id : world.links.find((l) => l.id === last.id)?.from;
}

class Tracer {
  readonly index: LinkIndex;
  private readonly seen = new Set<string>();

  constructor(
    private readonly world: World,
    private readonly model: Model,
  ) {
    this.index = indexLinks(world);
  }

  fromNode(node: Node): Crumb[] {
    if (node.fogged) return [];
    const task = node.task;
    if (task?.waiting === 'attendant' && task.remaining > 0) {
      const held: Crumb = { kind: 'node', id: node.id, reason: 'held' };
      return task.attend === undefined ? [held] : [held, { kind: 'node', id: task.attend, reason: 'absent' }];
    }
    if (task?.started === false) {
      // Waiting to start: follow whatever it's short of.
      for (const [q, amount] of Object.entries(this.model.tasks?.[task.kind]?.consume ?? {})) {
        if ((node.stocks[q] ?? 0) < amount - 1e-9) return this.empty(node, q);
      }
    }
    if (availability(node) <= 0) return this.stopped(node);
    // As in status: unused time isn't a backlog, and a full input buffer is well stocked, not backed up.
    const perishable = perishables(this.model);
    const consumed = consumedBy(node, this.model);
    for (const q of Object.keys(node.limits)) {
      if (perishable.has(q) || consumed.has(q)) continue;
      if (this.isFull(node, q)) return this.full(node, q);
    }
    for (const q of this.index.fedWith.get(node.id) ?? []) {
      if (this.isEmpty(node, q)) return this.empty(node, q);
    }
    return [];
  }

  fromFlow(linkId: string): Crumb[] {
    const link = this.index.flowsById.get(linkId)!;
    if (!this.index.carrying.includes(link)) return [];
    const from = this.index.byId.get(link.from)!;
    const to = this.index.byId.get(link.to)!;
    const here: Crumb = { kind: 'link', id: link.id, reason: 'flow', quantity: link.quantity };
    if (link.effectiveCapacity < link.capacity - EPSILON) return this.closed(link.id);
    if (this.isFull(to, link.quantity)) return [here, ...this.full(to, link.quantity)];
    if (availability(from) <= 0) return [here, ...this.stopped(from)];
    if (link.delivered <= EPSILON && this.isEmpty(from, link.quantity)) return [here, ...this.empty(from, link.quantity)];
    return [];
  }

  /** A backed-up stock: find what won't take it. */
  private full(node: Node, q: string): Crumb[] {
    const here: Crumb = { kind: 'node', id: node.id, reason: 'full', quantity: q };
    if (!this.visit(`full:${node.id}:${q}`)) return [here];
    if (availability(node) <= 0) return [here, ...this.stopped(node)];

    for (const link of this.index.carrying) {
      if (link.from !== node.id || link.quantity !== q) continue;
      if (link.effectiveCapacity < link.capacity - EPSILON) return [here, ...this.closed(link.id)];
      const to = this.index.byId.get(link.to)!;
      if (this.isFull(to, q)) return [here, { kind: 'link', id: link.id, reason: 'flow', quantity: q }, ...this.full(to, q)];
    }
    for (const p of this.processes(node)) {
      if (!p.inputs?.[q]) continue;
      for (const out of Object.keys(p.outputs ?? {})) {
        if (this.isFull(node, out)) return [here, ...this.full(node, out)];
      }
    }
    return [here];
  }

  /** A starved stock: find what isn't sending. */
  private empty(node: Node, q: string): Crumb[] {
    const here: Crumb = { kind: 'node', id: node.id, reason: 'empty', quantity: q };
    if (!this.visit(`empty:${node.id}:${q}`)) return [here];

    // A machine whose job makes this: it's paused for someone, waiting for material, or still at it.
    const job = node.task;
    if (job && (this.model.tasks?.[job.kind]?.produce?.[q] ?? 0) > 0) {
      if (job.waiting === 'attendant' && job.remaining > 0) return [here, ...this.fromNode(node)];
      if (job.started === false) return [here, ...this.fromNode(node)];
      if (job.remaining > 0) return [here, { kind: 'node', id: node.id, reason: 'busy', value: job.remaining }];
    }

    for (const link of this.index.carrying) {
      if (link.to !== node.id || link.quantity !== q) continue;
      if (link.effectiveCapacity < link.capacity - EPSILON) return [here, ...this.closed(link.id)];
      const from = this.index.byId.get(link.from)!;
      const step: Crumb = { kind: 'link', id: link.id, reason: 'flow', quantity: q };
      if (availability(from) <= 0) return [here, step, ...this.stopped(from)];
      if (this.isEmpty(from, q)) return [here, step, ...this.empty(from, q)];
    }
    for (const p of this.processes(node)) {
      if (!p.outputs?.[q]) continue;
      if (availability(node) <= 0) return [here, ...this.stopped(node)];
      for (const input of Object.keys(p.inputs ?? {})) {
        if (this.isEmpty(node, input)) return [here, ...this.empty(node, input)];
      }
    }
    return [here];
  }

  /** A node at availability 0: find the influence (or input) that stopped it. */
  private stopped(node: Node): Crumb[] {
    const here: Crumb = { kind: 'node', id: node.id, reason: 'stopped' };
    if (!this.visit(`stopped:${node.id}`)) return [here];
    if ((node.params[AVAILABILITY] ?? 1) <= 0) return [here, { kind: 'node', id: node.id, reason: 'set' }];

    for (const link of this.index.influences) {
      if (link.to !== node.id || link.write !== AVAILABILITY) continue;
      const value = evaluateShape(link.shape, link.perceived);
      const stops = link.mode === 'multiply' ? value <= EPSILON : value < 0;
      if (!stops) continue;
      return [here, { kind: 'link', id: link.id, reason: 'influence' }, ...this.signal(link.from, link.read)];
    }
    return [here];
  }

  /** A flow whose capacity is cut: find the influence that cut it. */
  private closed(linkId: string): Crumb[] {
    const link = this.index.flowsById.get(linkId)!;
    const here: Crumb = { kind: 'link', id: link.id, reason: 'closed', quantity: link.quantity };
    if (link.capacity <= 0) return [here, { kind: 'link', id: link.id, reason: 'set' }];
    for (const influence of this.index.influences) {
      if (influence.to !== link.id) continue;
      return [here, { kind: 'link', id: influence.id, reason: 'influence' }, ...this.signal(influence.from, influence.read)];
    }
    return [here];
  }

  /**
   * What an influence read. A stock level continues into "why so soon?"; a parameter continues into
   * whatever drives it; a stopped source is followed further. Ends where nothing more is modelled.
   */
  private signal(nodeId: string, read: Read): Crumb[] {
    const source = this.index.byId.get(nodeId)!;
    if ('stock' in read) {
      return [{ kind: 'node', id: nodeId, reason: 'level', quantity: read.stock }, ...this.soSoon(source, read.stock)];
    }
    if ('param' in read && read.param === AVAILABILITY && availability(source) <= 0) return this.stopped(source);
    if ('param' in read) {
      const value = source.effective[read.param] ?? 0;
      return [{ kind: 'node', id: nodeId, reason: 'reading', param: read.param, value }, ...this.drivers(source, read.param)];
    }
    return [{ kind: 'node', id: nodeId, reason: 'signal' }];
  }

  /**
   * Why did this stock build so soon? Its rated rate is the producing process's rate with additions
   * only (the duty); multiplying influences are the conditions that sped it up. Follows the strongest.
   */
  private soSoon(node: Node, q: string): Crumb[] {
    if (!this.visit(`soon:${node.id}:${q}`)) return [];
    for (const p of this.processes(node)) {
      if (!((p.outputs?.[q] ?? 0) > 0)) continue;
      const factors = this.index.influences
        .filter((l) => l.to === node.id && l.write === p.rate && l.mode === 'multiply')
        .map((l) => ({ link: l, value: evaluateShape(l.shape, l.perceived) }));
      const factor = factors.reduce((product, f) => product * f.value, 1);
      if (factor <= 1 + 1e-6) continue;
      const strongest = factors.reduce((a, b) => (b.value > a.value ? b : a));
      return [
        { kind: 'node', id: node.id, reason: 'faster', quantity: q, factor },
        { kind: 'link', id: strongest.link.id, reason: 'influence' },
        ...this.signal(strongest.link.from, strongest.link.read),
      ];
    }
    return [];
  }

  /** What drives a parameter: the strongest influence on it, followed back. Empty if it's a plain reading. */
  private drivers(node: Node, param: string): Crumb[] {
    if (!this.visit(`drivers:${node.id}:${param}`)) return [];
    const onIt = this.index.influences
      .filter((l) => l.to === node.id && l.write === param)
      .map((l) => ({ link: l, value: evaluateShape(l.shape, l.perceived) }));
    // Multipliers away from 1 (conditions) rank above additions away from 0 (contributions); within each, the bigger effect.
    const effect = (f: (typeof onIt)[number]) =>
      f.link.mode === 'multiply' ? Math.abs(Math.log(Math.max(f.value, EPSILON))) : Math.abs(f.value);
    const rank = (f: (typeof onIt)[number]) => (f.link.mode === 'multiply' ? 1 : 0);
    const strongest = onIt
      .filter((f) => effect(f) > EPSILON)
      .sort((a, b) => rank(b) - rank(a) || effect(b) - effect(a))[0];
    if (!strongest) return [];
    return [{ kind: 'link', id: strongest.link.id, reason: 'influence' }, ...this.signal(strongest.link.from, strongest.link.read)];
  }

  private processes(node: Node) {
    return this.model.types?.[node.type]?.processes ?? [];
  }

  private isFull(node: Node, q: string): boolean {
    const limit = node.limits[q];
    return limit !== undefined && limit > 0 && (node.stocks[q] ?? 0) >= limit * STRAIN_THRESHOLD;
  }

  private isEmpty(node: Node, q: string): boolean {
    return (node.stocks[q] ?? 0) <= EPSILON && (this.index.inflow.get(node.id)?.[q] ?? 0) <= EPSILON;
  }

  private visit(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }
}
