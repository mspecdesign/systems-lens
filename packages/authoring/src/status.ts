import { DAY, getNode, summarise, until, type TimedInput, type World } from '@systems-lens/engine';
import { lookup } from './check';
import { ids } from './compile';
import { clock, duration, label, whys } from './explain';
import { clockTime, dayIndex, worldTime, type Recipe } from './recipe';

/**
 * Where an order stands, in its own words, for any recipe: what's done, what's left to make,
 * which materials won't cover it, what was guessed, and when it'll be done. Read from the live
 * world, so it holds at any moment, not just at the start.
 */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A world time as people say it: "Thu 3 Dec 10:12" with a date in the recipe, "Thu 10:12, day 5" without. */
export function when(recipe: Recipe, world: World, time = world.time): string {
  const start = clockTime(recipe.now.time);
  if (recipe.now.date) {
    const d = new Date(Date.parse(`${recipe.now.date}T00:00:00Z`) + (start + time) * 1000);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hh}:${mm}`;
  }
  return `${clock(world, time)}, day ${Math.floor((start + time) / DAY) + 1}`;
}

/** A value as people read it: amounts in their unit, dates as dates, anything else as written. */
export function written(recipe: Recipe, v: number | string, unit?: string): string {
  if (typeof v === 'number') return amount(v, unit);
  if (/^\s*\d{4}-\d{2}-\d{2}/.test(v)) {
    try {
      return landing(recipe, v);
    } catch {
      return v;
    }
  }
  return v;
}

/** When a written time lands, said as written: a bare date reads as a date, "Wed 16 Dec", not "Wed 16 Dec 00:00". */
export function landing(recipe: Recipe, written: string, from = 0): string {
  const at = whenAt(recipe, worldTime(recipe, written, from));
  return /^\s*\d{4}-\d{2}-\d{2}\s*$/.test(written) ? at.replace(/ 00:00$/, '') : at;
}

/** A world time said as a date, from the recipe alone (no world needed). */
export function whenAt(recipe: Recipe, time: number): string {
  return when(recipe, { time, clock: dayIndex(recipe.now.day) * DAY + clockTime(recipe.now.time) } as World, time);
}

/** An amount in its unit: grams read as kilograms once there are enough of them. */
export function amount(value: number, unit?: string): string {
  if (unit === 'g' && Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)} kg`;
  // Whole numbers for big amounts; three significant figures for small ones, so 0.25 and 0.34 stay apart.
  const shown = Math.abs(value) >= 100 ? Math.round(value).toLocaleString('en-AU') : Number(value.toPrecision(3)).toLocaleString('en-AU', { maximumFractionDigits: 6 });
  return `${shown}${unit ? ` ${unit}` : ''}`;
}

/** How much of a quantity there is anywhere in the world: piles, benches, machines. */
export const total = (world: World, quantity: string) => world.nodes.reduce((t, n) => t + (n.stocks[quantity] ?? 0), 0);

export const labelOf = (recipe: Recipe, item: string) => recipe.items.find((i) => i.id === item)?.label ?? item;
export const soft = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
/** "enclosure" -> "enclosures"; "relay expansion (LOGO! DM8)" -> "relay expansions (LOGO! DM8)". */
export const plural = (s: string): string => {
  const bracket = /^(.*?)(\s*\(.*\))$/.exec(s);
  if (bracket) return `${plural(bracket[1]!)}${bracket[2]}`;
  return s.endsWith('s') ? s : `${s}s`;
};

export function done(recipe: Recipe, world: World): number {
  return Math.floor((getNode(world, ids.order).stocks[recipe.deliver.item] ?? 0) + 1e-6);
}

/** Each made item still to make (work orders not yet used), in recipe order. */
export function toMake(recipe: Recipe, world: World): { item: string; label: string; left: number }[] {
  return recipe.steps.map((s) => ({ item: s.makes, label: labelOf(recipe, s.makes), left: Math.ceil(total(world, ids.workOrders(s.makes)) - 1e-6) }));
}

/**
 * Bought items and materials: how much is on hand (anywhere), how much the work still to make
 * needs, and the shortfall.
 */
export function materials(recipe: Recipe, world: World): { item: string; label: string; unit?: string; onHand: number; need: number; short: number }[] {
  const made = new Set(recipe.steps.map((s) => s.makes));
  return recipe.items
    .filter((i) => !made.has(i.id) && i.id !== recipe.deliver.item)
    .map((i) => {
      let need = 0;
      for (const s of recipe.steps) need += total(world, ids.workOrders(s.makes)) * (s.uses?.[i.id] ?? 0);
      const onHand = total(world, i.id);
      return { item: i.id, label: i.label ?? i.id, ...(i.unit ? { unit: i.unit } : {}), onHand, need, short: Math.max(0, need - onHand) };
    });
}

/** The order at a glance, as lines of plain text. */
export function progress(recipe: Recipe, world: World): string[] {
  const what = plural(soft(labelOf(recipe, recipe.deliver.item)));
  const lines = [`${done(recipe, world)} of ${recipe.deliver.quantity} ${what} done.`];
  const left = toMake(recipe, world).filter((m) => m.left > 0 && m.item !== recipe.deliver.item);
  if (left.length) lines.push(`Still to make: ${left.map((m) => `${m.left} x ${soft(m.label)}`).join(', ')}.`);
  for (const m of materials(recipe, world)) {
    if (m.short <= 1e-6) continue;
    // What's on order and not landed yet counts against the shortfall.
    const due = (recipe.items.find((i) => i.id === m.item)?.supply?.ordered ?? [])
      .map((o) => ({ q: o.quantity, at: worldTime(recipe, o.eta), eta: o.eta }))
      .filter((o) => o.at > world.time)
      .sort((a, b) => a.at - b.at);
    const coming = due.reduce((t, o) => t + o.q, 0);
    const still = m.short - coming;
    const order = coming > 0 ? ` and ${amount(coming, m.unit)} on order (next lands ${landing(recipe, due[0]!.eta)})` : '';
    lines.push(
      still > 1e-6
        ? `Short of ${soft(m.label)}: ${amount(m.onHand, m.unit)} on hand${order} for ${amount(m.need, m.unit)} still needed (short ${amount(still, m.unit)}).`
        : `Waiting on ${soft(m.label)}: ${amount(m.onHand, m.unit)} on hand${order} covers the ${amount(m.need, m.unit)} still needed.`,
    );
  }
  return lines;
}

/** Each guess, said plainly with its current value and how far it might be out. */
export function assumptions(recipe: Recipe): string[] {
  return (recipe.assumed ?? []).map((a) => {
    const value = lookup(recipe, a.at);
    const unit = unitAt(recipe, a.at);
    const shown = typeof value === 'number' ? amount(value, unit) : typeof value === 'object' && value !== null ? window(value) : String(value);
    const note = /[.!?"]$/.test(a.note) ? a.note : `${a.note}.`;
    const range = a.range ? ` Could be ${written(recipe, a.range[0], unit)} to ${written(recipe, a.range[1], unit)}.` : '';
    return `${place(recipe, a.at)}: ${shown}. ${note}${range}`;
  });
}

/** The unit of a value an `at` points at: an item's own unit, for what's on hand or what a step uses of it. */
function unitAt(recipe: Recipe, at: string): string | undefined {
  const [section, id, field, item] = at.split('.');
  const unitOf = (i?: string) => recipe.items.find((x) => x.id === i)?.unit;
  if (section === 'items' && field === 'onHand') return unitOf(id);
  if (section === 'steps' && field === 'uses') return unitOf(item);
  return undefined;
}

/** Where an `at` reference points, in words: "PETG filament on hand", "Clean up mid plate: time for each". */
export function place(recipe: Recipe, at: string): string {
  const [section, id, ...rest] = at.split('.');
  const field = rest.join('.');
  if (section === 'now') return id === 'time' ? 'The time now' : 'Today';
  if (section === 'deliver') return id === 'done' ? 'Already done' : 'The order';
  if (section === 'items') {
    const name = labelOf(recipe, id ?? '');
    if (field === 'onHand') return `${name} on hand`;
    if (field === 'supply.leadTime') return `${name}: lead time`;
    if (field.startsWith('supply.ordered.')) return `${name}: on order`;
    return `${name}: ${field}`;
  }
  if (section === 'steps') {
    const step = recipe.steps.find((s) => s.makes === id);
    const name = step?.label ?? `Making ${id}`;
    if (field === 'work.time' || field === 'job.time') return `${name}: time for each`;
    if (rest[0] === 'uses' && rest[1]) return `${name}: ${soft(labelOf(recipe, rest[1]))} for each`;
    if (rest[0] === 'job' && rest[1] === 'holds') return `${name}: hold point`;
    return `${name}: ${field}`;
  }
  if (section === 'people') {
    const name = recipe.people.find((p) => p.id === id)?.label ?? id;
    return rest[0] === 'around' ? `${name}: hours` : `${name}: ${field}`;
  }
  if (section === 'machines') return `${recipe.machines.find((m) => m.id === id)?.label ?? id}: ${field}`;
  return at;
}

function window(value: object): string {
  const w = value as { days?: unknown; from?: unknown; to?: unknown };
  if (w.from !== undefined && w.to !== undefined) return `${Array.isArray(w.days) ? w.days.join(', ') : String(w.days)} ${w.from} to ${w.to}`;
  return JSON.stringify(value);
}

export interface Finish {
  /** Seconds from now until the order is complete, if it is within the horizon. */
  at?: number;
  /** The answer, dated, in one sentence. */
  text: string;
  /** If it stalls: how many it gets to, and why (5 Whys from the step that delivers). */
  stuckAt?: number;
  whys: string[];
}

/**
 * When will the order be done? Runs the real model forward until it is, or until the horizon. If it
 * stalls, says how far it got and why, from the step that makes the delivered item.
 */
export function finish(
  recipe: Recipe,
  world: World,
  horizonDays = 90,
  inputs: TimedInput[] = [],
  count = recipe.deliver.quantity,
  dt = 60,
): Finish {
  const target = count;
  const complete = (w: World) => (getNode(w, ids.order).stocks[recipe.deliver.item] ?? 0) >= target - 1e-6;
  const r = until(world, {}, complete, { horizon: horizonDays * DAY, inputs: ahead(inputs, world), dt });
  const what = plural(soft(labelOf(recipe, recipe.deliver.item)));
  const howMany = target < recipe.deliver.quantity ? `${target} of the ${recipe.deliver.quantity} ${what} are` : `All ${target} ${what} are`;
  if (r.at !== undefined) {
    const lead = r.at > 0 ? ` (${r.at < 2 * DAY ? duration(r.at) : `${Math.round(r.at / DAY)} days`} from now)` : '';
    return { at: r.at, text: `${howMany} done ${when(recipe, world, world.time + r.at)}${lead}.`, whys: [] };
  }
  const stuckAt = done(recipe, r.world);
  return {
    text: `Not within ${horizonDays} days: it stalls at ${stuckAt} of ${target} ${what}.`,
    stuckAt,
    whys: whys(r.world, deliveringNode(recipe, r.world)),
  };
}

/** Scheduled inputs still to come for a world (those already past have happened, or never will in this run). */
export const ahead = (inputs: TimedInput[], world: World) => inputs.filter((i) => i.at >= world.time);

/** The node that makes the delivered item: its bench, or the first machine running it. */
export function deliveringNode(recipe: Recipe, world: World): string {
  const item = recipe.deliver.item;
  const bench = ids.station(item);
  if (world.nodes.some((n) => n.id === bench)) return bench;
  const machine = recipe.machines.find((m) => m.running?.makes === item);
  return machine ? ids.machine(machine.id) : ids.order;
}

// ---------------------------------------------------------------- By area: the group summaries

const STATE_WORDS: Record<string, string> = {
  working: 'working',
  ok: 'running',
  done: 'finished and waiting to be unloaded',
  strained: 'needing attention',
  failed: 'stopped',
  idle: 'idle',
  fogged: 'not yet modelled',
};
const STATE_ORDER = ['failed', 'strained', 'done', 'working', 'ok', 'idle', 'fogged'];

/**
 * Each area of the workshop as one line: how many of what's in it are in each state, then what
 * needs attention by name, with the first of its whys. A green area can still hide a red member
 * (the watermelon): naming them is the point.
 */
export function areas(world: World, groupingId = 'workshop'): string[] {
  const grouping = world.groupings.find((g) => g.id === groupingId);
  if (!grouping) return [];
  const summaries = summarise(world, {}, groupingId);
  const top = grouping.groups.filter((g) => g.parent === undefined).map((g) => g.id);
  const shown = grouping.groups.filter((g) => g.parent !== undefined && top.includes(g.parent));
  return shown.flatMap((g) => {
    const s = summaries.get(g.id);
    if (!s || s.members.length === 0) return [];
    const counts = STATE_ORDER.filter((k) => s.condition.counts[k as keyof typeof s.condition.counts])
      .map((k) => `${s.condition.counts[k as keyof typeof s.condition.counts]} ${STATE_WORDS[k]}`)
      .join(', ');
    // The problem, and its root cause if there's a chain: "H2D 3 is paused…: Shaun (home) isn't there (back Mon 06:00)".
    // Members sharing a root cause share a line.
    const clean = (l: string) => l.replace(/^Problem: |^\d+\. Why\? /, '').replace(/\s+<- \w+ cause$/, '').replace(/\.$/, '');
    const byRoot = new Map<string, { id: string; problem: string }[]>();
    for (const id of s.members) {
      const n = world.nodes.find((x) => x.id === id)!;
      if (n.status !== 'strained' && n.status !== 'failed') continue;
      const lines = whys(world, id);
      const problem = lines.length ? clean(lines[0]!) : label(world, id);
      const root = lines.length > 1 ? clean(lines[lines.length - 1]!) : '';
      byRoot.set(root, [...(byRoot.get(root) ?? []), { id, problem }]);
    }
    const attention = [...byRoot.entries()].flatMap(([root, list]) => {
      if (!root) return list.map((x) => x.problem);
      if (list.length === 1) return [`${list[0]!.problem}: ${root}`];
      return [`${list.length} of them (${list.map((x) => soft(label(world, x.id))).join('; ')}): ${root}`];
    });
    return [`${g.label ?? g.id}: ${counts}.${attention.length ? ` ${attention.join('. ')}.` : ''}`];
  });
}
