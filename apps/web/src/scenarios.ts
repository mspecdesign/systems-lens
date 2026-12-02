import {
  indexLinks,
  resolve,
  sum,
  type Input,
  type Layer,
  type LayerCell,
  type Link,
  type Model,
  type Node,
  type TimedInput,
  type World,
} from '@systems-lens/engine';
import {
  areas,
  assumptions,
  build,
  clock as weekClock,
  controlPanels,
  cuttingBoards,
  deliveries,
  duration,
  dustRanger,
  ids,
  label,
  nextPresent,
  progress,
  when,
  whys as authoredWhys,
  type Recipe,
} from '@systems-lens/authoring';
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
  /** The document it was built from, if any: what Save writes out. */
  recipe?: Recipe;
  /** Inputs that land at a world time as the clock runs: orders arriving at their ETAs. */
  scheduled?: TimedInput[];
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
}

// ---------------------------------------------------------------- Any recipe

const isBookkeeping = (q: string) => q.startsWith('wo:') || q.startsWith('time:');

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

/** Turn a name into an id fit for keys and storage. */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'recipe';

/**
 * A scenario for any recipe: built from nothing, run on 1-minute ticks, explained in its own words.
 * Nothing here knows which order it is; `extra` adds what a particular one needs (such as a delivery button).
 */
export function fromRecipe(recipe: Recipe, extra: Partial<Scenario> = {}): Scenario {
  return {
    id: `recipe:${slug(recipe.name)}`,
    label: recipe.name,
    recipe,
    scheduled: deliveries(recipe),
    start: () => build(recipe),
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
    clock: (w) => when(recipe, w),
    whys: (w, id) => authoredWhys(w, id),
    overview: (w) => {
      const sections: Section[] = [{ title: 'The order', lines: progress(recipe, w) }];
      const machines = w.nodes.filter((n) => n.type === 'machine');
      if (machines.length) sections.push({ title: 'Machines', lines: machines.map((m) => `${label(w, m.id)}: ${jobState(w, m) ?? 'idle'}`) });
      const byArea = areas(w);
      if (byArea.length) sections.push({ title: 'By area', lines: byArea });
      const guessed = assumptions(recipe);
      if (guessed.length) sections.push({ title: 'Assumed', lines: guessed });
      return sections;
    },
    actions: () => [],
    ...extra,
  };
}

/** Essential Dynamics' Dust Ranger order, with the one event that matters most: the filament landing. */
const dustRangerScenario = fromRecipe(dustRanger, {
  id: 'dust-ranger',
  label: 'Essential Dynamics: Dust Ranger order',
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
});

/** The recipes that come with the app. Opened recipes join these at run time. */
export const builtIn: Scenario[] = [
  dustRangerScenario,
  fromRecipe(cuttingBoards, { label: 'Example: market cutting boards' }),
  fromRecipe(controlPanels, { label: 'Example: control panels (supply)' }),
];
