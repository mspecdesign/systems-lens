import {
  forecast,
  getNode,
  indexLinks,
  resolve,
  sum,
  until,
  type Input,
  type Layer,
  type LayerCell,
  type Link,
  type Model,
  type Node,
  type World,
} from '@systems-lens/engine';
import { build, clock as weekClock, duration, dustRanger, ids, label, nextPresent, whys as authoredWhys } from '@systems-lens/authoring';
import { STATUS_COLOUR } from './style';

export interface Action {
  label: string;
  title?: string;
  disabled?: boolean;
  inputs: Input[];
}

export interface Section {
  title: string;
  lines: string[];
}

/** Everything the app needs to show one system: how to start it, run it, draw it and explain it. */
export interface Scenario {
  id: string;
  label: string;
  start: () => World;
  model: Model;
  /** Tick size in seconds: a minute suits a job shop; a second suits machinery. */
  dt: number;
  speeds: { label: string; value: number }[];
  layers: { id: string; label: string; layer: Layer }[];
  /** Bookkeeping that stays off the map (it's in the panel instead). */
  hidden?: { node?: (n: Node) => boolean; link?: (l: Link) => boolean };
  clock: (world: World) => string;
  whys: (world: World, id: string) => string[];
  overview: (world: World) => Section[];
  actions: (world: World) => Action[];
  nodeActions?: (world: World, node: Node) => Action[];
  /** Expensive questions answered on request, by running the real tick forward. */
  forecastFinish?: (world: World) => string;
}

// ---------------------------------------------------------------- The Dust Ranger order (authored from scratch)

/** Real date and time at world time 0: Sunday 1 Nov 2026, 14:00. */
const ORDER_EPOCH = new Date('2026-11-01T14:00:00').getTime();
const realDate = (time: number) =>
  new Date(ORDER_EPOCH + time * 1000).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const isBookkeeping = (q: string) => q.startsWith('wo:') || q.startsWith('time:');
const enclosuresDone = (w: World) => Math.floor((getNode(w, ids.order).stocks.enclosure ?? 0) + 1e-6);

/** What a machine is doing, in a few words. */
export function jobState(w: World, n: Node): string | undefined {
  const t = n.task;
  if (!t) return undefined;
  const what = (w.defs?.quantities?.[t.kind]?.label ?? t.kind).replace(/^./, (c) => c.toLowerCase());
  if (t.started === false) return `waiting for material to start ${what}`;
  if (t.waiting === 'attendant' && t.remaining > 0) {
    const back = t.attend ? nextPresent(w, t.attend) : undefined;
    return `paused at a hold point (${what}), waiting for ${t.attend ? label(w, t.attend) : 'someone'}${back === undefined ? '' : ` (back ${weekClock(w, back)})`}`;
  }
  if (t.waiting === 'attendant') return `finished ${what}, waiting to be unloaded`;
  return `${what}: ${duration(t.remaining)} left`;
}

/** Seconds until a running job next needs someone: its next hold point, or the end. */
export function nextStop(n: Node): number | undefined {
  const t = n.task;
  if (!t || t.started === false || t.waiting === 'attendant' || t.remaining <= 0) return undefined;
  const elapsed = t.duration - t.remaining;
  const hold = t.holds?.find((h) => h > elapsed + 1e-9);
  return (hold ?? t.duration) - elapsed;
}

/** Status colours; size from what's moving, with running machines large. */
const flowLayer: Layer = (w) => {
  const { inflow, outflow } = indexLinks(w);
  const through = new Map(w.nodes.map((n) => [n.id, Math.max(sum(inflow.get(n.id) ?? {}), sum(outflow.get(n.id) ?? {}))] as const));
  const busiest = Math.max(1e-9, ...through.values());
  return new Map(
    w.nodes.map((n): [string, LayerCell] => {
      const job = n.task && n.task.started !== false && !n.task.waiting ? 0.75 : 0;
      return [n.id, { colour: STATUS_COLOUR[n.status], label: shortState(w, n), intensity: Math.max(job, through.get(n.id)! / busiest) }];
    }),
  );
};

/** Piles sized by how much they hold (relative to the fullest pile counted in the same unit). */
const stockLayer: Layer = (w) => {
  const quantities = resolve(w, {}).quantities ?? {};
  const level = (n: Node) => sum(Object.fromEntries(Object.entries(n.stocks).filter(([q]) => !isBookkeeping(q))));
  const unitOf = (n: Node) => quantities[Object.keys(n.stocks).find((q) => !isBookkeeping(q)) ?? '']?.unit ?? '';
  const piles = w.nodes.filter((n) => n.type === 'pile' || n.type === 'order');
  const most = new Map<string, number>();
  for (const p of piles) most.set(unitOf(p), Math.max(most.get(unitOf(p)) ?? 1e-9, level(p)));
  return new Map(
    w.nodes.map((n): [string, LayerCell] => {
      if (n.type !== 'pile' && n.type !== 'order') return [n.id, { colour: STATUS_COLOUR[n.status], intensity: 0.15 }];
      const v = level(n);
      const unit = unitOf(n);
      const text = unit === 'g' ? `${(v / 1000).toFixed(1)} kg` : `${Math.round(v)}`;
      return [n.id, { colour: v <= 1e-6 ? STATUS_COLOUR.strained : STATUS_COLOUR.ok, label: text, intensity: v / most.get(unit)! }];
    }),
  );
};

function shortState(w: World, n: Node): string {
  if (n.task) {
    const t = n.task;
    if (t.started === false) return 'waiting for material';
    if (t.waiting === 'attendant') return t.remaining > 0 ? 'paused: needs you' : 'done: unload';
    return `${duration(t.remaining)} left`;
  }
  if (n.type === 'pile' || n.type === 'order') {
    const [q, v] = Object.entries(n.stocks).find(([k]) => !isBookkeeping(k)) ?? ['', 0];
    const unit = w.defs?.quantities?.[q]?.unit;
    return unit === 'g' ? `${(v / 1000).toFixed(1)} kg` : `${Math.round(v + 1e-6)} on hand`;
  }
  return n.status;
}

const order: Scenario = {
  id: 'dust-ranger',
  label: 'Essential Dynamics: Dust Ranger order',
  start: () => build(dustRanger),
  model: {},
  dt: 60,
  speeds: [
    { label: 'Pause', value: 0 },
    { label: '1 min/s', value: 60 },
    { label: '1 h/s', value: 3600 },
    { label: '1 day/s', value: 86400 },
  ],
  layers: [
    { id: 'flow', label: 'Status', layer: flowLayer },
    { id: 'stock', label: 'Stock', layer: stockLayer },
  ],
  hidden: { node: (n) => n.id === ids.plan, link: (l) => l.kind === 'flow' && l.quantity.startsWith('wo:') },
  clock: (w) => realDate(w.time),
  whys: (w, id) => authoredWhys(w, id),
  overview: (w) => {
    const plan = getNode(w, ids.plan).stocks;
    const petgOnHand = w.nodes.reduce((t, n) => t + (n.stocks.petg ?? 0), 0);
    const petgNeeded = (plan['wo:upper-housing'] ?? 0) * 560 + (plan['wo:lower-housing'] ?? 0) * 650;
    const machines = w.nodes.filter((n) => n.type === 'machine');
    return [
      {
        title: 'The order',
        lines: [
          `${enclosuresDone(w)} of 100 enclosures done.`,
          `Still to make: ${Math.ceil(plan['wo:enclosure'] ?? 0)} enclosures, ${Math.ceil(plan['wo:lower-housing'] ?? 0)} lower and ${Math.ceil(plan['wo:upper-housing'] ?? 0)} upper housings to start.`,
          `Filament: ${(petgOnHand / 1000).toFixed(1)} kg on hand for ${(petgNeeded / 1000).toFixed(1)} kg still to print${petgOnHand < petgNeeded ? `: short ${((petgNeeded - petgOnHand) / 1000).toFixed(1)} kg` : ''}.`,
        ],
      },
      { title: 'Printers', lines: machines.map((m) => `${label(w, m.id)}: ${jobState(w, m) ?? 'idle'}`) },
    ];
  },
  actions: (w) => [
    {
      label: '60 kg filament arrives',
      title: 'The PETG on order lands now',
      disabled: w.nodes.some((n) => n.attrs.received === true),
      inputs: [
        { type: 'receive', nodeId: ids.stock('petg'), stocks: { petg: 60000 } },
        { type: 'patch', nodeId: ids.stock('petg'), patch: { attrs: { received: true } } },
      ],
    },
  ],
  forecastFinish: (w) => {
    const done = (x: World) => (getNode(x, ids.order).stocks.enclosure ?? 0) >= 100;
    const r = until(w, {}, done, { horizon: 60 * 86400 });
    if (r.at !== undefined) return `The 100th enclosure is done ${realDate(w.time + r.at)}.`;
    const stuck = enclosuresDone(r.world);
    return `Not within 60 days: it stalls at ${stuck} of 100. ${authoredWhys(r.world, ids.machine('h2d-3')).slice(0, 3).join(' ')}`;
  },
};

export const scenarios: Scenario[] = [order];
