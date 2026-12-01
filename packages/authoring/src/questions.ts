import { DAY, getNode, until, type TimedInput, type World } from '@systems-lens/engine';
import { ids } from './compile';
import { duration, whys } from './explain';
import { worldTime, type Question, type Recipe } from './recipe';
import { ahead, amount, assumptions, deliveringNode, done, finish, labelOf, materials, plural, soft, total, when, whenAt } from './status';

/**
 * Questions as data (DESIGN §3): each is a named thing with typed inputs and a plain-language
 * answer, so the app can offer it as a control, a test can pose it, and a recipe can keep it to be
 * asked again tomorrow. Every answer carries its reasons, what it assumes, and how far it looked.
 */

export interface Answer {
  /** The question, in words. */
  question: string;
  /** The answer, in one or two sentences, dated where it can be. */
  answer: string;
  /** Why: the 5 Whys, or the figures behind the answer. */
  reasons: string[];
  /** The guesses it rests on. */
  assumptions: string[];
  /** When it was asked (world time, said as a date), and how far ahead it looked. */
  asOf: string;
  reach: string;
  /** The world time of what was asked about (done, run out), if it happens within reach: for comparing answers. */
  at?: number;
  /** For "ready by": whether it is. */
  ready?: boolean;
}

/** What the app offers, and what each kind of question needs. */
export const CATALOGUE: { ask: Question['ask']; title: string; needs?: 'time' | 'item' }[] = [
  { ask: 'finish', title: 'When will it be done?' },
  { ask: 'ready-by', title: 'Will it be ready by…?', needs: 'time' },
  { ask: 'runs-out', title: 'When does … run out?', needs: 'item' },
  { ask: 'holding-up', title: "What's holding it up right now?" },
];

/** The items a "runs out" question can ask about: what's bought, not made. */
export function boughtItems(recipe: Recipe): { id: string; label: string }[] {
  const made = new Set(recipe.steps.map((s) => s.makes));
  return recipe.items.filter((i) => !made.has(i.id) && i.id !== recipe.deliver.item).map((i) => ({ id: i.id, label: i.label ?? i.id }));
}

/** The question in words, as a person would ask it (`from`: the world time it's asked at). */
export function phrase(recipe: Recipe, q: Question, from = 0): string {
  const order = `all ${recipe.deliver.quantity} ${plural(soft(labelOf(recipe, recipe.deliver.item)))}`;
  switch (q.ask) {
    case 'finish':
      return `When will ${order} be done?`;
    case 'ready-by':
      return `Will ${order} be ready by ${readable(recipe, q.by, from)}?`;
    case 'runs-out':
      return `When does the ${soft(labelOf(recipe, q.item))} run out?`;
    case 'holding-up':
      return "What's holding the order up right now?";
  }
}

/** Answer a question about the world as it stands, looking at most `horizonDays` ahead. */
export function answer(recipe: Recipe, world: World, q: Question, horizonDays = 90, inputs: TimedInput[] = []): Answer {
  const base = { question: phrase(recipe, q, world.time), assumptions: assumptions(recipe), asOf: when(recipe, world) };
  const looked = `Looked up to ${horizonDays} days ahead, if nothing changes and the assumptions hold.`;
  switch (q.ask) {
    case 'finish': {
      const f = finish(recipe, world, horizonDays, inputs);
      return { ...base, answer: f.text, reasons: f.whys, reach: looked, ...(f.at !== undefined ? { at: world.time + f.at } : {}) };
    }
    case 'ready-by':
      return { ...base, ...readyBy(recipe, world, q.by, horizonDays, inputs) };
    case 'runs-out':
      return { ...base, ...runsOut(recipe, world, q.item, horizonDays, inputs), reach: looked };
    case 'holding-up':
      return { ...base, ...holdingUp(recipe, world), reach: 'Right now; nothing was run forward.' };
  }
}

function readyBy(recipe: Recipe, world: World, by: string, horizonDays: number, inputs: TimedInput[]): Pick<Answer, 'answer' | 'reasons' | 'reach' | 'at' | 'ready'> {
  const deadline = worldTime(recipe, by, world.time);
  const target = recipe.deliver.quantity;
  const what = plural(soft(labelOf(recipe, recipe.deliver.item)));
  const complete = (w: World) => done(recipe, w) >= target;
  const window = Math.max(0, deadline - world.time);
  const r = until(world, {}, complete, { horizon: window, inputs: ahead(inputs, world) });
  const reach = `Looked to ${when(recipe, world, deadline)}${r.at === undefined ? ` and up to ${horizonDays} days beyond` : ''}, if nothing changes and the assumptions hold.`;

  if (r.at !== undefined) {
    const spare = window - r.at;
    return {
      answer: `Yes. All ${target} ${what} are done ${when(recipe, world, world.time + r.at)}, ${spare < 2 * DAY ? duration(spare) : `${Math.round(spare / DAY)} days`} before.`,
      reasons: [],
      reach,
      at: world.time + r.at,
      ready: true,
    };
  }
  // Not by then: how far it gets, why, and when it would be done.
  const byThen = done(recipe, r.world);
  const later = finish(recipe, r.world, horizonDays, inputs);
  const late = later.at === undefined ? '' : ` It would be done ${when(recipe, world, r.world.time + later.at)}, ${lateBy(deadline, r.world.time + later.at)} late.`;
  return {
    answer: `No. ${byThen} of ${target} ${what} are done by ${when(recipe, world, deadline)}.${late}`,
    reasons: whys(r.world, deliveringNode(recipe, r.world)),
    reach,
    ...(later.at !== undefined ? { at: r.world.time + later.at } : {}),
    ready: false,
  };
}

const lateBy = (deadline: number, at: number) => (at - deadline < 2 * DAY ? duration(at - deadline) : `${Math.round((at - deadline) / DAY)} days`);

function runsOut(recipe: Recipe, world: World, item: string, horizonDays: number, inputs: TimedInput[]): Pick<Answer, 'answer' | 'reasons' | 'at'> {
  const unit = recipe.items.find((i) => i.id === item)?.unit;
  const name = soft(labelOf(recipe, item));
  const uses = recipe.steps.map((s) => s.uses?.[item] ?? 0).filter((n) => n > 0);
  if (uses.length === 0) return { answer: `Nothing in the recipe uses the ${name}.`, reasons: [] };
  const smallest = Math.min(...uses);
  const of = (w: World) => materials(recipe, w).find((m) => m.item === item)!;
  // Run out: the stock can't supply the next use, and what's left anywhere won't cover what's still needed.
  const out = (w: World) => (getNode(w, ids.stock(item)).stocks[item] ?? 0) < smallest - 1e-9 && of(w).short > 1e-6;

  const now = of(world);
  const figures = `${amount(now.onHand, unit)} on hand now; ${amount(now.need, unit)} still needed for the order.`;
  if (out(world)) return { answer: `It has run out: ${amount(now.short, unit)} short.`, reasons: [figures], at: world.time };

  const r = until(world, {}, out, { horizon: horizonDays * DAY, inputs: ahead(inputs, world) });
  if (r.at === undefined) {
    const covered = of(r.world).short <= 1e-6;
    return {
      answer: covered ? `It doesn't run out: there's enough for the rest of the order.` : `Not within ${horizonDays} days.`,
      reasons: [figures],
    };
  }
  // What was used: what's gone, plus anything delivered along the way.
  const received = ahead(inputs, world)
    .filter((i) => i.at <= r.world.time && i.input.type === 'receive')
    .reduce((t, i) => t + ((i.input as { stocks: Record<string, number> }).stocks[item] ?? 0), 0);
  const used = total(world, item) + received - total(r.world, item);
  const perDay = used / Math.max(r.at / DAY, 1e-9);
  const left = of(r.world);
  return {
    answer: `It runs out ${when(recipe, world, world.time + r.at)} (${r.at < 2 * DAY ? duration(r.at) : `${Math.round(r.at / DAY)} days`} from now), ${amount(left.short, unit)} short of what the order still needs.`,
    reasons: [figures, `Used at about ${amount(perDay, unit)} a day until then.`],
    at: world.time + r.at,
  };
}

function holdingUp(recipe: Recipe, world: World): Pick<Answer, 'answer' | 'reasons'> {
  if (done(recipe, world) >= recipe.deliver.quantity) return { answer: 'Nothing: the order is complete.', reasons: [] };
  const lines = whys(world, deliveringNode(recipe, world));
  if (lines.length === 0) {
    const step = recipe.steps.find((s) => s.makes === recipe.deliver.item);
    return { answer: `Nothing right now: ${soft(step?.label ?? 'the last step')} is going.`, reasons: [] };
  }
  return { answer: lines[0]!.replace(/^Problem: /, ''), reasons: lines.slice(1) };
}

/** A written time, said as the app says dates: "2026-12-12 08:00" -> "Sat 12 Dec 08:00". */
function readable(recipe: Recipe, text: string, from: number): string {
  try {
    return whenAt(recipe, worldTime(recipe, text, from));
  } catch {
    return text;
  }
}
