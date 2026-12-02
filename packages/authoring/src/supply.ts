import { DAY, applyInput, step, type TimedInput, type World } from '@systems-lens/engine';
import { ids } from './compile';
import { duration } from './explain';
import { seconds, worldTime, type Recipe } from './recipe';
import { ahead, amount, done, finish, labelOf, materials, plural, soft, whenAt } from './status';


/**
 * Supply: what's on order and how long an order takes. Orders already placed land as scheduled
 * deliveries (inputs at their ETA); a lead time says when an order placed now would land. Two
 * questions live here: when must each part be ordered by, and which part sets the finish date.
 */

/** How far supply questions look: lead times run to weeks, so further than the rest. */
export const SUPPLY_HORIZON_DAYS = 180;

const receive = (item: string, quantity: number, at: number): TimedInput => ({
  at,
  input: { type: 'receive', nodeId: ids.stock(item), stocks: { [item]: quantity } },
});

/** Orders already placed, as deliveries landing at their ETAs (world time). */
export function deliveries(recipe: Recipe): TimedInput[] {
  return recipe.items.flatMap((i) => (i.supply?.ordered ?? []).map((o) => receive(i.id, o.quantity, worldTime(recipe, o.eta))));
}

/** What's on order for an item and not yet landed at this world time. */
export function onOrder(recipe: Recipe, item: string, time: number): { quantity: number; next?: number } {
  const due = (recipe.items.find((i) => i.id === item)?.supply?.ordered ?? []).map((o) => ({ quantity: o.quantity, at: worldTime(recipe, o.eta) })).filter((o) => o.at > time);
  return { quantity: due.reduce((t, o) => t + o.quantity, 0), ...(due.length ? { next: Math.min(...due.map((o) => o.at)) } : {}) };
}

/** Bought items still short once what's on order is counted: how many more to order. */
export function toOrder(recipe: Recipe, world: World): { item: string; label: string; unit?: string; quantity: number; leadTime?: number }[] {
  return materials(recipe, world).flatMap((m) => {
    const more = m.short - onOrder(recipe, m.item, world.time).quantity;
    if (more <= 1e-6) return [];
    const lead = recipe.items.find((i) => i.id === m.item)?.supply?.leadTime;
    return [{ item: m.item, label: m.label, ...(m.unit ? { unit: m.unit } : {}), quantity: Math.ceil(more - 1e-9), ...(lead ? { leadTime: seconds(lead) } : {}) }];
  });
}

/** If everything still short were ordered now: deliveries landing after each lead time (where one's known). */
export function orderedNow(recipe: Recipe, world: World): TimedInput[] {
  return toOrder(recipe, world).flatMap((o) => (o.leadTime === undefined ? [] : [receive(o.item, o.quantity, world.time + o.leadTime)]));
}

const span = (s: number) => (s < 2 * DAY ? duration(s) : `${Math.round(s / DAY)} days`);

export interface OrderBy {
  item: string;
  label: string;
  quantity: number;
  /** World time it's first needed beyond what's on hand and on order; absent if not within reach. */
  neededAt?: number;
  /** Latest world time to order it, if the lead time is known. */
  orderBy?: number;
}

/**
 * When must each part still to order be ordered by? Run the job as if supply were unlimited, and
 * note when each part is first dipped into beyond what's on hand and already on order. That moment,
 * less its lead time, is the latest it can be ordered without holding the job up.
 */
export function orderBy(recipe: Recipe, world: World, inputs: TimedInput[] = [], horizonDays = SUPPLY_HORIZON_DAYS): OrderBy[] {
  const needs = toOrder(recipe, world);
  if (needs.length === 0) return [];
  const dt = 300;
  // Unlimited supply: each part still to order lands now, in full.
  const pending = [...ahead([...deliveries(recipe), ...inputs], world)].sort((a, b) => a.at - b.at);
  let w = needs.reduce((x, n) => applyInput(x, receive(n.item, n.quantity, world.time).input), world);
  const extra = new Map(needs.map((n) => [n.item, n.quantity]));
  // Everything already on order counts as coming, whenever it lands: more is needed only beyond it.
  const coming = new Map(needs.map((n) => [n.item, onOrder(recipe, n.item, world.time).quantity]));
  const start = new Map(needs.map((n) => [n.item, stock(w, n.item)]));
  const arrived = new Map(needs.map((n) => [n.item, 0]));
  const needed = new Map<string, number>();
  const target = recipe.deliver.quantity;

  for (let t = 0; t <= horizonDays * DAY && needed.size < needs.length && done(recipe, w) < target; t += dt) {
    while (pending.length && pending[0]!.at <= w.time) {
      const next = pending.shift()!;
      if (next.input.type === 'receive') for (const [q, v] of Object.entries(next.input.stocks)) if (arrived.has(q)) arrived.set(q, arrived.get(q)! + v);
      w = applyInput(w, next.input);
    }
    for (const n of needs) {
      if (needed.has(n.item)) continue;
      // Used so far, against what there'd have been without the extra.
      const used = start.get(n.item)! + arrived.get(n.item)! - stock(w, n.item);
      const withoutExtra = start.get(n.item)! - extra.get(n.item)! + coming.get(n.item)!;
      if (used > withoutExtra + 1e-6) needed.set(n.item, w.time);
    }
    w = step(w, dt, {}).world;
  }

  return needs
    .map((n) => {
      const at = needed.get(n.item);
      return {
        item: n.item,
        label: n.label,
        quantity: n.quantity,
        ...(at !== undefined ? { neededAt: at } : {}),
        ...(at !== undefined && n.leadTime !== undefined ? { orderBy: at - n.leadTime } : {}),
      };
    })
    .sort((a, b) => (a.orderBy ?? a.neededAt ?? Infinity) - (b.orderBy ?? b.neededAt ?? Infinity));
}

/** Everything held anywhere of an item (shelf, benches, machines). */
const stock = (w: World, item: string) => w.nodes.reduce((t, n) => t + (n.stocks[item] ?? 0), 0);

/** The order-by answer, in words. */
export function orderByAnswer(recipe: Recipe, world: World, inputs: TimedInput[] = []): { answer: string; reasons: string[] } {
  const list = orderBy(recipe, world, inputs);
  if (list.length === 0) return { answer: "Nothing more to order: what's on hand and on order covers the job.", reasons: [] };
  const unit = (item: string) => recipe.items.find((i) => i.id === item)?.unit;
  // "5 more controllers", "4.0 kg more PETG filament".
  const more = (o: OrderBy) => `${amount(o.quantity, unit(o.item))} more ${unit(o.item) || o.quantity === 1 ? soft(o.label) : plural(soft(o.label))}`;
  const line = (o: OrderBy) => {
    const what = more(o);
    if (o.neededAt === undefined) return `${what}: not needed within ${SUPPLY_HORIZON_DAYS} days.`;
    if (o.orderBy === undefined) return `${what}: needed ${whenAt(recipe, o.neededAt)}; no lead time given, so no order-by date.`;
    if (o.orderBy < world.time) {
      const lead = o.neededAt - o.orderBy;
      return `${what}: already late. Needed ${whenAt(recipe, o.neededAt)}; ordered now, it lands ${whenAt(recipe, world.time + lead)}, ${span(world.time + lead - o.neededAt)} after.`;
    }
    return `${what}: order by ${whenAt(recipe, o.orderBy)} (needed ${whenAt(recipe, o.neededAt)}).`;
  };
  const first = list[0]!;
  const late = list.filter((o) => o.orderBy !== undefined && o.orderBy < world.time);
  const answer = late.length
    ? `${late.length === 1 ? `The ${soft(late[0]!.label)} is` : `${late.length} parts are`} already late to order: order now. ${late.length === 1 ? '' : `First: ${soft(late[0]!.label)}.`}`.trim()
    : first.orderBy !== undefined
      ? `First to order: ${more(first)}, by ${whenAt(recipe, first.orderBy)}.`
      : `${list.length} part${list.length === 1 ? '' : 's'} still to order; none has a lead time, so no order-by dates yet.`;
  return { answer, reasons: list.map(line) };
}

/**
 * Which part sets the finish date? Assume everything still short is ordered now and lands after its
 * lead time. Then, one part at a time, bring that part's deliveries forward to now: the part whose
 * arrival moves the finish most is the one setting the date.
 */
export function critical(recipe: Recipe, world: World, inputs: TimedInput[] = []): { answer: string; reasons: string[]; at?: number } {
  const all = [...deliveries(recipe), ...inputs];
  const assumed = orderedNow(recipe, world);
  const unknown = toOrder(recipe, world).filter((o) => o.leadTime === undefined);
  // Five-minute ticks: these runs span weeks, and there are one per incoming part.
  const base = finish(recipe, world, SUPPLY_HORIZON_DAYS, [...all, ...assumed], undefined, 300);
  const reasons: string[] = [];
  if (assumed.length) reasons.push(`Assumes what's still short is ordered now: ${toOrder(recipe, world).filter((o) => o.leadTime !== undefined).map((o) => `${soft(o.label)} lands ${whenAt(recipe, world.time + o.leadTime!)}`).join('; ')}.`);
  if (unknown.length) reasons.push(`No lead time for: ${unknown.map((o) => soft(o.label)).join(', ')}. Those never arrive in this run.`);

  // Each incoming part, brought forward to now.
  const incoming = [...new Set([...all, ...assumed].filter((i) => i.at > world.time && i.input.type === 'receive').flatMap((i) => Object.keys((i.input as { stocks: Record<string, number> }).stocks)))];
  const gains = incoming.map((item) => {
    const isItem = (i: TimedInput) => i.input.type === 'receive' && (i.input as { stocks: Record<string, number> }).stocks[item] !== undefined;
    const now = [...all, ...assumed].map((i) => (isItem(i) ? { ...i, at: world.time } : i));
    // Only sooner matters, so a run can stop once it's past the base finish.
    const reach = base.at === undefined ? SUPPLY_HORIZON_DAYS : base.at / DAY + 1;
    const f = finish(recipe, world, reach, now, undefined, 300);
    return { item, at: f.at };
  });

  if (base.at === undefined) {
    const fixes = gains.filter((g) => g.at !== undefined);
    const answer = fixes.length
      ? `It doesn't finish as it stands. With the ${fixes.map((g) => soft(labelOf(recipe, g.item))).join(' or ')} here now, it would.`
      : `It doesn't finish within ${SUPPLY_HORIZON_DAYS} days even with everything ordered now. ${base.text}`;
    return { answer, reasons: [...reasons, ...base.whys] };
  }
  const finishAt = world.time + base.at;
  const ranked = gains.map((g) => ({ ...g, gain: g.at === undefined ? 0 : base.at! - g.at })).sort((a, b) => b.gain - a.gain);
  for (const g of ranked) reasons.push(`${labelOf(recipe, g.item)} here now: ${g.gain < 60 ? 'no sooner' : `${span(g.gain)} sooner`}.`);
  const top = ranked[0];
  const answer =
    top && top.gain >= 60
      ? `The ${soft(labelOf(recipe, top.item))}: everything's done ${whenAt(recipe, finishAt)}, and that's what it waits on. Here now, it would be ${span(top.gain)} sooner.`
      : `No part sets the date: everything's done ${whenAt(recipe, finishAt)}, and no delivery coming sooner would change that. The work itself does.`;
  return { answer, reasons, at: finishAt };
}
