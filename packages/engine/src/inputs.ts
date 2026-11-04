import { indexLinks } from './graph';
import { readValue } from './influence';
import type { Attr, Defs, Grouping, Task, World } from './types';
import { validate } from './validate';
import { cloneWorld, copyGrouping, getNode, makeLink, makeNode, type LinkSpec, type NodeSpec } from './world';

/** Fields are merged into the node, key by key. */
export interface NodePatch {
  stocks?: Record<string, number>;
  limits?: Record<string, number>;
  params?: Record<string, number>;
  attrs?: Record<string, Attr>;
  fogged?: boolean;
}

/**
 * Open a node up into components: the onion's next layer. The node becomes a group (in every
 * grouping that holds it) whose members are the components, plus the node itself if kept.
 */
export interface Refinement {
  nodeId: string;
  /** Id of the group the node becomes. Must be new. */
  groupId: string;
  label?: string;
  /** The components. */
  add: NodeSpec[];
  /** New links: among components, and between components and the rest of the system. */
  links?: LinkSpec[];
  /** Existing links moved onto a component: link id -> node id, replacing whichever end was the refined node. */
  reattach?: Record<string, string>;
  /** Keep the original node as a member (default). If not, every link touching it must be reattached and its stocks handed over. */
  keep?: boolean;
  /** When the original goes: quantity -> component that receives that stock. */
  handover?: Record<string, string>;
}

/**
 * Everything outside the tick that changes state comes through here: player actions, simulation
 * feeds, business data, telemetry, and changes to the structure of the system itself. Each is
 * deterministic, so a log of inputs replays exactly. Statuses and effective parameters refresh on
 * the next tick. Structural inputs are checked, and throw rather than leave a broken world.
 */
export type Input =
  | { type: 'dispatch'; nodeId: string; task: JobSpec }
  | { type: 'collect'; nodeId: string }
  | { type: 'patch'; nodeId: string; patch: NodePatch }
  /** A delivery: adds to stocks, rather than setting them. */
  | { type: 'receive'; nodeId: string; stocks: Record<string, number> }
  | { type: 'addNode'; node: NodeSpec; group?: Record<string, string> }
  | { type: 'removeNode'; nodeId: string }
  | { type: 'addLink'; link: LinkSpec }
  | { type: 'removeLink'; linkId: string }
  | { type: 'setGrouping'; grouping: Grouping }
  | { type: 'removeGrouping'; groupingId: string }
  | { type: 'refine'; refine: Refinement }
  | { type: 'define'; defs: Defs }
  | { type: 'setClock'; clock: number };

export function applyInput(world: World, input: Input): World {
  const next = cloneWorld(world);

  switch (input.type) {
    case 'dispatch': {
      const node = getNode(next, input.nodeId);
      if (node.task) throw new Error(`Node ${node.id} already has a task`);
      if (!(input.task.duration > 0)) throw new Error('Task duration must be positive');
      node.task = makeTask(input.task);
      return next;
    }
    case 'collect': {
      const node = getNode(next, input.nodeId);
      if (!node.task || node.task.remaining > 0) throw new Error(`Node ${node.id} has nothing to collect`);
      node.task = null;
      return next;
    }
    case 'patch': {
      const node = getNode(next, input.nodeId);
      const { stocks, limits, params, attrs, fogged } = input.patch;
      Object.assign(node.stocks, stocks);
      Object.assign(node.limits, limits);
      Object.assign(node.params, params);
      Object.assign(node.attrs, attrs);
      if (fogged !== undefined) node.fogged = fogged;
      return next;
    }
    case 'receive': {
      const node = getNode(next, input.nodeId);
      for (const [q, amount] of Object.entries(input.stocks)) node.stocks[q] = (node.stocks[q] ?? 0) + amount;
      return checked(next);
    }
    case 'addNode': {
      next.nodes.push(makeNode(input.node));
      // Optionally place it: grouping id -> group id.
      for (const [groupingId, groupId] of Object.entries(input.group ?? {})) {
        const grouping = next.groupings.find((g) => g.id === groupingId);
        if (!grouping) throw new Error(`No grouping ${groupingId}`);
        grouping.members[input.node.id] = groupId;
      }
      return checked(next);
    }
    case 'removeNode': {
      getNode(next, input.nodeId);
      removeNode(next, input.nodeId);
      return checked(next);
    }
    case 'addLink': {
      addLinks(next, [input.link]);
      return checked(next);
    }
    case 'removeLink': {
      if (!next.links.some((l) => l.id === input.linkId)) throw new Error(`No link ${input.linkId}`);
      removeLinks(next, (l) => l.id === input.linkId);
      return checked(next);
    }
    case 'setGrouping': {
      next.groupings = next.groupings.filter((g) => g.id !== input.grouping.id);
      next.groupings.push(copyGrouping(input.grouping));
      return checked(next);
    }
    case 'removeGrouping': {
      if (!next.groupings.some((g) => g.id === input.groupingId)) throw new Error(`No grouping ${input.groupingId}`);
      next.groupings = next.groupings.filter((g) => g.id !== input.groupingId);
      return next;
    }
    case 'refine':
      refine(next, input.refine);
      return checked(next);
    case 'define': {
      // Merge new definitions over the world's own: invent a quantity, a node type, a task, as it becomes known.
      const d = next.defs ?? {};
      next.defs = {
        quantities: { ...d.quantities, ...input.defs.quantities },
        types: { ...d.types, ...input.defs.types },
        tasks: { ...d.tasks, ...input.defs.tasks },
      };
      return checked(next);
    }
    case 'setClock':
      next.clock = input.clock;
      return next;
  }
}

export function dispatch(world: World, nodeId: string, task: JobSpec): World {
  return applyInput(world, { type: 'dispatch', nodeId, task });
}

export function collect(world: World, nodeId: string): World {
  return applyInput(world, { type: 'collect', nodeId });
}

function refine(world: World, r: Refinement): void {
  const original = getNode(world, r.nodeId);
  const taken = new Set([
    ...world.nodes.map((n) => n.id),
    ...world.links.map((l) => l.id),
    ...world.groupings.flatMap((g) => g.groups.map((group) => group.id)),
  ]);
  if (taken.has(r.groupId)) throw new Error(`Refinement group id ${r.groupId} is already in use`);
  const components = new Set(r.add.map((n) => n.id));

  world.nodes.push(...r.add.map(makeNode));

  for (const [linkId, target] of Object.entries(r.reattach ?? {})) {
    const link = world.links.find((l) => l.id === linkId);
    if (!link) throw new Error(`No link ${linkId} to reattach`);
    if (!components.has(target)) throw new Error(`Link ${linkId} can only be reattached to a new component, not ${target}`);
    if (link.from === r.nodeId) link.from = target;
    else if (link.to === r.nodeId) link.to = target;
    else throw new Error(`Link ${linkId} doesn't touch ${r.nodeId}`);
  }

  addLinks(world, r.links ?? []);

  const keep = r.keep ?? true;
  if (!keep) {
    const stuck = world.links.filter((l) => l.from === r.nodeId || l.to === r.nodeId).map((l) => l.id);
    if (stuck.length > 0) throw new Error(`Links still attached to ${r.nodeId}: ${stuck.join(', ')}`);
    for (const [q, level] of Object.entries(original.stocks)) {
      if (level === 0) continue;
      const receiver = r.handover?.[q];
      if (!receiver || !components.has(receiver)) throw new Error(`No component to hand ${q} over to`);
      const node = getNode(world, receiver);
      node.stocks[q] = (node.stocks[q] ?? 0) + level;
    }
  }

  // The node becomes a group, wherever it sat, in every grouping.
  for (const grouping of world.groupings) {
    const parent = grouping.members[r.nodeId];
    grouping.groups.push({ id: r.groupId, ...(r.label ? { label: r.label } : {}), ...(parent ? { parent } : {}) });
    for (const id of components) grouping.members[id] = r.groupId;
    if (keep) grouping.members[r.nodeId] = r.groupId;
  }

  if (!keep) removeNode(world, r.nodeId);
}

function addLinks(world: World, specs: LinkSpec[]): void {
  const added = specs.map(makeLink);
  world.links.push(...added);
  // A new influence starts out perceiving what it reads now, not zero.
  const index = indexLinks(world);
  for (const link of added) {
    if (link.kind !== 'influence') continue;
    const source = index.byId.get(link.from);
    if (source) link.perceived = readValue(source, link.read, index);
  }
}

function removeNode(world: World, nodeId: string): void {
  world.nodes = world.nodes.filter((n) => n.id !== nodeId);
  removeLinks(world, (l) => l.from === nodeId || l.to === nodeId);
  for (const grouping of world.groupings) delete grouping.members[nodeId];
}

/** Remove links, and any influences left pointing at a removed flow. */
function removeLinks(world: World, doomed: (l: World['links'][number]) => boolean): void {
  const gone = new Set(world.links.filter(doomed).map((l) => l.id));
  world.links = world.links.filter((l) => !gone.has(l.id) && !(l.kind === 'influence' && gone.has(l.to)));
}

/** Structural edits must leave a consistent world: references resolve, ids are unique. */
function checked(world: World): World {
  const problems = validate(world, {});
  if (problems.length > 0) throw new Error(`Edit leaves the world inconsistent:\n${problems.join('\n')}`);
  return world;
}

/** A job to start on a node. `remaining` starts it part-way through (already running when the world was set up). */
export interface JobSpec {
  kind: string;
  duration: number;
  remaining?: number;
  holds?: number[];
  attend?: string;
  repeat?: boolean;
}

function makeTask(j: JobSpec): Task {
  if (!(j.duration > 0)) throw new Error('Task duration must be positive');
  const running = j.remaining !== undefined;
  return {
    kind: j.kind,
    duration: j.duration,
    remaining: running ? Math.max(0, Math.min(j.duration, j.remaining!)) : j.duration,
    // A fresh job waits for what it consumes; one already running has had it.
    started: running,
    ...(j.holds ? { holds: [...j.holds].sort((a, b) => a - b) } : {}),
    ...(j.attend !== undefined ? { attend: j.attend } : {}),
    ...(j.repeat ? { repeat: true } : {}),
  };
}
