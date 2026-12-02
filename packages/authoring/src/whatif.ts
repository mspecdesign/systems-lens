import { DAY, type TimedInput } from '@systems-lens/engine';
import { lookup, readRecipe, type Problem } from './check';
import { build, ids } from './compile';
import { duration } from './explain';
import { answer, type Answer } from './questions';
import { worldTime, type Question, type Recipe } from './recipe';
import { amount, labelOf, landing, place, plural, soft, whenAt, written } from './status';

/**
 * What-if, kept honest (DESIGN §3): a comparison of two runs of the same model from the same
 * start, one with some changes. It never says what will happen; it says what the model does under
 * each, and how far apart they land.
 */

/**
 * A change, as data. `set` changes a value in the recipe, by its place (the same references as
 * assumptions: "items.petg.onHand", "steps.sanded.work.time"). `receive` is a delivery landing at
 * a written time ("2026-11-09 10:00" or "mon 10:00"), in the item's own unit.
 */
export type Change = { set: string; to: number | string } | { receive: string; amount: number; on: string };

export interface WhatIf {
  name?: string;
  changes: Change[];
}

/** A changed recipe and the deliveries to schedule, or the problems with the changes. */
export type Applied = { recipe: Recipe; inputs: TimedInput[]; problems: [] } | { recipe?: undefined; inputs?: undefined; problems: Problem[] };

/** Apply changes to a recipe: values set in a copy (then checked like any recipe), deliveries scheduled. */
export function applyChanges(recipe: Recipe, changes: Change[]): Applied {
  const copy = JSON.parse(JSON.stringify(recipe)) as Recipe;
  const problems: Problem[] = [];
  const deliveries: { item: string; amount: number; on: string; k: number }[] = [];

  changes.forEach((c, k) => {
    const at = `changes.${k}`;
    if ('set' in c) {
      const was = lookup(copy, c.set);
      if (was === undefined && !settable(copy, c.set)) return problems.push({ at, message: `"${c.set}" doesn't point at a value in this recipe.` });
      if (was !== undefined && typeof was !== typeof c.to)
        return problems.push({ at, message: `${place(recipe, c.set)} is ${typeof was === 'number' ? 'a number' : 'written as text'}; got ${JSON.stringify(c.to)}.` });
      setAt(copy, c.set, c.to);
    } else {
      if (!recipe.items.some((i) => i.id === c.receive) || c.receive === recipe.deliver.item)
        return problems.push({ at, message: `"${c.receive}" isn't an item that's kept in stock.` });
      if (!(c.amount > 0)) return problems.push({ at, message: 'A delivery is more than nothing.' });
      deliveries.push({ item: c.receive, amount: c.amount, on: c.on, k });
    }
  });

  // The changed recipe must still be a recipe: same checks, same plain words.
  const read = readRecipe(copy);
  problems.push(...read.problems.map((p) => ({ at: p.at, message: `With the change: ${p.message}` })));

  const inputs: TimedInput[] = [];
  for (const d of deliveries) {
    try {
      const t = worldTime(copy, d.on);
      if (t < 0) throw new Error(`${d.on} is before now.`);
      inputs.push({ at: t, input: { type: 'receive', nodeId: ids.stock(d.item), stocks: { [d.item]: d.amount } } });
    } catch (e) {
      problems.push({ at: `changes.${d.k}`, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return problems.length ? { problems } : { recipe: read.recipe!, inputs, problems: [] };
}

/** A change, said plainly: "PETG filament on hand: 17.0 kg -> 20.0 kg", "60.0 kg PETG filament arrives Mon 9 Nov 10:00". */
export function describeChange(recipe: Recipe, c: Change): string {
  if ('set' in c) {
    const was = lookup(recipe, c.set);
    const unit = unitOf(recipe, c.set);
    const show = (v: unknown) => (typeof v === 'number' ? amount(v, unit) : String(v));
    return `${place(recipe, c.set)}: ${was === undefined ? 'nothing' : show(was)} -> ${show(c.to)}`;
  }
  const item = recipe.items.find((i) => i.id === c.receive);
  let on = c.on;
  try {
    on = landing(recipe, c.on);
  } catch {
    // Said as written.
  }
  // "5 controllers arrive", "60.0 kg PETG filament arrives".
  const many = !item?.unit && c.amount !== 1;
  return `${amount(c.amount, item?.unit)} ${many ? plural(soft(labelOf(recipe, c.receive))) : soft(labelOf(recipe, c.receive))} ${many ? 'arrive' : 'arrives'} ${on}`;
}

export interface Comparison {
  question: string;
  changes: string[];
  base: Answer;
  changed: Answer;
  /** How far apart they land, in words. */
  difference: string;
}

/**
 * Ask the same question of the recipe as it is and with the changes, both from the recipe's own
 * "now", so the only difference is the change.
 */
export function compare(recipe: Recipe, q: Question, whatIf: WhatIf, horizonDays = 90): Comparison | { problems: Problem[] } {
  const applied = applyChanges(recipe, whatIf.changes);
  if (!applied.recipe) return { problems: applied.problems };
  const base = answer(recipe, build(recipe), q, horizonDays);
  const changed = answer(applied.recipe, build(applied.recipe), q, horizonDays, applied.inputs);
  return {
    question: base.question,
    changes: whatIf.changes.map((c) => describeChange(recipe, c)),
    base,
    changed,
    difference: difference(recipe, q, base, changed),
  };
}

/** How two answers to the same question differ, in words. */
export function difference(recipe: Recipe, q: Question, base: Answer, changed: Answer): string {
  const date = (a: Answer) => whenAt(recipe, a.at!);
  if (q.ask === 'ready-by' && base.ready !== changed.ready)
    return changed.ready ? `Ready in time with the change (done ${date(changed)}); not without it.` : `Not ready in time with the change; ready without it (done ${date(base)}).`;
  if (q.ask === 'holding-up' || q.ask === 'limits' || q.ask === 'cover')
    return base.answer === changed.answer ? 'The same answer: compare the reasons for any change in the detail.' : 'A different answer: compare the two.';
  const event = q.ask === 'runs-out' ? 'Runs out' : 'Done';
  if (base.at === undefined && changed.at === undefined) return 'Neither gets there within reach.';
  if (base.at === undefined) return `${event} ${date(changed)} with the change; not within reach without it.`;
  if (changed.at === undefined) return `${event} ${date(base)} without the change; not within reach with it.`;
  const d = changed.at - base.at;
  if (Math.abs(d) < 60) return 'No difference.';
  return `${event} ${span(Math.abs(d))} ${d < 0 ? 'sooner' : 'later'} with the change.`;
}

const span = (s: number) => (s < 2 * DAY ? duration(s) : `${(s / DAY).toFixed(s < 10 * DAY ? 1 : 0)} days`);

export interface Sensitivity {
  at: string;
  /** The assumption, said plainly, with its range. */
  label: string;
  low: Answer;
  high: Answer;
  /** How far apart the answers land across the range (seconds), or undefined if one end never gets there. */
  swing?: number;
  /** One line: what each end of the range gives. */
  text: string;
}

/**
 * Which assumptions matter for this question: each with a range is tried at both ends, everything
 * else as it is. Sorted with the biggest mover first. Assumptions without a range aren't tried.
 */
export function sensitivity(recipe: Recipe, q: Question, horizonDays = 90): { tried: Sensitivity[]; untried: string[] } {
  const tried: Sensitivity[] = [];
  const untried: string[] = [];
  for (const a of recipe.assumed ?? []) {
    const value = lookup(recipe, a.at);
    if (!a.range || (typeof value !== 'number' && typeof value !== 'string')) {
      untried.push(place(recipe, a.at));
      continue;
    }
    const ask = (v: number | string) => {
      const r = applyChanges(recipe, [{ set: a.at, to: v }]);
      return r.recipe ? answer(r.recipe, build(r.recipe), q, horizonDays) : undefined;
    };
    const low = ask(a.range[0]);
    const high = ask(a.range[1]);
    if (!low || !high) {
      untried.push(place(recipe, a.at));
      continue;
    }
    const unit = unitOf(recipe, a.at);
    // Neither end gets there: no movement to measure, so it counts as none.
    const swing = low.at !== undefined && high.at !== undefined ? Math.abs(high.at - low.at) : low.at === undefined && high.at === undefined ? 0 : undefined;
    const end = (x: Answer) => (x.at !== undefined ? whenAt(recipe, x.at) : 'not within reach');
    const moves =
      swing === undefined ? 'changes whether it happens at all' : low.at === undefined ? "doesn't get there at either end" : swing < 60 ? 'makes no difference' : `moves it ${span(swing)}`;
    tried.push({
      at: a.at,
      label: `${place(recipe, a.at)}, ${written(recipe, a.range[0], unit)} to ${written(recipe, a.range[1], unit)}`,
      low,
      high,
      ...(swing !== undefined ? { swing } : {}),
      text: `${written(recipe, a.range[0], unit)}: ${end(low)}; ${written(recipe, a.range[1], unit)}: ${end(high)}. It ${moves}.`,
    });
  }
  // Biggest mover first; "changes whether it happens at all" counts as the biggest.
  tried.sort((x, y) => (y.swing ?? Infinity) - (x.swing ?? Infinity));
  return { tried, untried };
}

// ---------------------------------------------------------------- Helpers

function unitOf(recipe: Recipe, at: string): string | undefined {
  const [section, id, field, item] = at.split('.');
  const u = (i?: string) => recipe.items.find((x) => x.id === i)?.unit;
  if (section === 'items' && field === 'onHand') return u(id);
  if (section === 'steps' && field === 'uses') return u(item);
  return undefined;
}

/** Whether a missing value could be set: its parent exists (an item with no "onHand" yet, say). */
function settable(recipe: Recipe, at: string): boolean {
  const parts = at.split('.');
  return parts.length > 1 && typeof lookup(recipe, parts.slice(0, -1).join('.')) === 'object';
}

/** Set a value in a recipe in place, by the same references `lookup` reads. */
function setAt(recipe: Recipe, at: string, value: unknown): void {
  const parts = at.split('.');
  const last = parts.pop()!;
  const parent = lookup(recipe, parts.join('.')) as Record<string, unknown> | unknown[];
  if (Array.isArray(parent)) parent[Number(last)] = value;
  else parent[last] = value;
}
