import { DAY, applyInput, getNode, step, timeInState, until, type TimedInput, type World } from '@systems-lens/engine';
import { ids } from './compile';
import { duration, whys } from './explain';
import { worldTime, type Question, type Recipe } from './recipe';
import { SUPPLY_HORIZON_DAYS, critical, deliveries, orderByAnswer } from './supply';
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
  { ask: 'limits', title: 'What limits output?' },
  { ask: 'cover', title: 'Which supply is it most exposed to?' },
  { ask: 'order-by', title: 'When does each part need ordering by?' },
  { ask: 'critical', title: 'Which part sets the finish date?' },
];

/** The items a "runs out" question can ask about: what's bought, not made. */
export function boughtItems(recipe: Recipe): { id: string; label: string }[] {
  const made = new Set(recipe.steps.map((s) => s.makes));
  return recipe.items.filter((i) => !made.has(i.id) && i.id !== recipe.deliver.item).map((i) => ({ id: i.id, label: i.label ?? i.id }));
}

/** The question in words, as a person would ask it (`from`: the world time it's asked at). */
export function phrase(recipe: Recipe, q: Question, from = 0): string {
  switch (q.ask) {
    case 'finish':
      return `When will ${some(recipe, q.count)} be done?`;
    case 'ready-by':
      return `Will ${some(recipe, q.count)} be ready by ${readable(recipe, q.by, from)}?`;
    case 'runs-out':
      return `When does the ${soft(labelOf(recipe, q.item))} run out?`;
    case 'holding-up':
      return "What's holding the order up right now?";
    case 'limits':
      return 'What limits output?';
    case 'cover':
      return 'Which supply is the order most exposed to?';
    case 'order-by':
      return 'When does each part need ordering by?';
    case 'critical':
      return 'Which part sets the finish date?';
  }
}

/** "all 14 pump starters", or "4 of the 14 pump starters". */
function some(recipe: Recipe, count?: number): string {
  const what = plural(soft(labelOf(recipe, recipe.deliver.item)));
  return count !== undefined && count < recipe.deliver.quantity ? `${count} of the ${recipe.deliver.quantity} ${what}` : `all ${recipe.deliver.quantity} ${what}`;
}

/** Answer a question about the world as it stands, looking at most `horizonDays` ahead. */
export function answer(recipe: Recipe, world: World, q: Question, horizonDays = 90, inputs: TimedInput[] = []): Answer {
  const base = { question: phrase(recipe, q, world.time), assumptions: assumptions(recipe), asOf: when(recipe, world) };
  const extra = inputs;
  // Orders already placed land at their ETAs in every run.
  inputs = [...deliveries(recipe), ...inputs];
  const looked = `Looked up to ${horizonDays} days ahead, if nothing changes and the assumptions hold.`;
  switch (q.ask) {
    case 'finish': {
      const f = finish(recipe, world, horizonDays, inputs, q.count);
      return { ...base, answer: f.text, reasons: f.whys, reach: looked, ...(f.at !== undefined ? { at: world.time + f.at } : {}) };
    }
    case 'ready-by':
      return { ...base, ...readyBy(recipe, world, q.by, horizonDays, inputs, q.count) };
    case 'runs-out':
      return { ...base, ...runsOut(recipe, world, q.item, horizonDays, inputs), reach: looked };
    case 'holding-up':
      return { ...base, ...holdingUp(recipe, world), reach: 'Right now; nothing was run forward.' };
    case 'limits':
      return { ...base, ...limits(recipe, world, inputs) };
    case 'cover':
      return { ...base, ...cover(recipe, world, inputs) };
    case 'order-by':
      return { ...base, ...orderByAnswer(recipe, world, extra), reach: supplyReach };
    case 'critical':
      return { ...base, ...critical(recipe, world, extra), reach: supplyReach };
  }
}

const supplyReach = `Looked up to ${SUPPLY_HORIZON_DAYS} days ahead, if nothing changes, the lead times hold and the assumptions hold.`;

// ---------------------------------------------------------------- What limits output? (time in state)

/** How far "what limits output" and "exposure" look: long enough to see a week's rhythm, short enough to stay honest. */
const WEEK_AHEAD = 7;
const pct = (part: number, whole: number) => `${Math.round((100 * part) / Math.max(whole, 1e-9))}%`;
const hours = (s: number) => `${Math.round(s / 3600)} h`;
const span = (s: number) => (s < 2 * DAY ? duration(s) : `${(s / DAY).toFixed(1)} days`);

/**
 * Where the time goes, over the next week or until the order's done: for each machine, how long it
 * runs, waits for a person, or waits for material; for each person, how busy they are while there.
 * The biggest loss of machine time is the answer; if the machines lose little, the busiest person.
 */
function limits(recipe: Recipe, world: World, inputs: TimedInput[]): Pick<Answer, 'answer' | 'reasons' | 'reach'> {
  const target = recipe.deliver.quantity;
  const r = timeInState(world, {}, { horizon: WEEK_AHEAD * DAY, inputs: ahead(inputs, world), until: (w) => done(recipe, w) >= target });
  const looked = r.time < WEEK_AHEAD * DAY ? `${span(r.time)} ahead, until the order was done` : `${WEEK_AHEAD} days ahead`;
  const reach = `Looked ${looked}, if nothing changes and the assumptions hold.`;
  if (r.time <= 0) return { answer: 'Nothing: the order is complete.', reasons: [], reach };

  const personLabel = (id: string) => recipe.people.find((p) => p.id === id)?.label ?? id;
  const causes = new Map<string, number>(); // what machine time is lost to, in words
  const lines: string[] = [];
  let machineTime = 0;
  let runningTime = 0;

  for (const m of recipe.machines) {
    const states = r.nodes[ids.machine(m.id)] ?? {};
    const person = recipe.steps.find((s) => s.makes === m.running?.makes)?.job?.attend;
    const name = person ? personLabel(person) : 'someone';
    const parts: [string, number][] = [];
    for (const [state, secs] of Object.entries(states)) {
      machineTime += secs;
      if (state === 'running') {
        runningTime += secs;
        parts.push(['running', secs]);
      } else if (state === 'held' || state === 'unload') {
        const cause = `waiting for ${name}`;
        causes.set(cause, (causes.get(cause) ?? 0) + secs);
        parts.push([state === 'held' ? `paused for ${name}` : `waiting for ${name} to unload it`, secs]);
      } else if (state.startsWith('waiting:wo:')) {
        parts.push(['nothing left to make', secs]);
      } else if (state.startsWith('waiting:')) {
        const cause = `waiting for ${soft(labelOf(recipe, state.slice('waiting:'.length)))}`;
        causes.set(cause, (causes.get(cause) ?? 0) + secs);
        parts.push([cause, secs]);
      }
    }
    const all = parts.reduce((t, [, s]) => t + s, 0);
    const shown = parts.sort((a, b) => b[1] - a[1]).filter(([, s]) => s / Math.max(all, 1) >= 0.01);
    if (shown.length) lines.push(`${m.label ?? m.id}: ${shown.map(([what, s]) => `${what} ${pct(s, all)}`).join(', ')}.`);
  }

  const people = recipe.people.map((p) => {
    const s = r.nodes[ids.person(p.id)] ?? {};
    return { label: p.label ?? p.id, present: s.present ?? r.time, busy: s.active ?? 0 };
  });
  // Tending a machine takes no modelled time, so "busy" is hands-on work at the benches.
  for (const p of people) lines.push(`${p.label}: there ${hours(p.present)} of the ${span(r.time)}; hands-on work takes ${pct(p.busy, p.present)} of that.`);

  const top = [...causes.entries()].sort((a, b) => b[1] - a[1])[0];
  const rate = (p: { busy: number; present: number }) => p.busy / Math.max(p.present, 1);
  const busiest = [...people].sort((a, b) => rate(b) - rate(a))[0];
  let answer: string;
  if (top && top[1] / machineTime >= 0.1) {
    answer = `The machines spend ${pct(top[1], machineTime)} of their time ${top[0]}. That's the biggest loss.`;
    // Waiting for a person who isn't busy: it's their hours, not their workload.
    const person = people.find((p) => top[0] === `waiting for ${p.label}`);
    if (person && rate(person) < 0.5) answer += ` It's when ${person.label} is there, not how busy: hands-on work takes ${pct(person.busy, person.present)} of those hours.`;
  }
  else if (busiest && rate(busiest) >= 0.85) answer = `${busiest.label}'s time: busy ${pct(busiest.busy, busiest.present)} of the hours they're there.`;
  else if (machineTime > 0 && runningTime / machineTime >= 0.85) answer = `The machines: running ${pct(runningTime, machineTime)} of the time.`;
  else {
    // Neither the machines nor the people: something they're waiting on. Say what, from the end of the run.
    const chain = whys(r.world, deliveringNode(recipe, r.world));
    const root = chain.length > 1 ? chain[chain.length - 1]!.replace(/^\d+\. Why\? /, '').replace(/\s+<- \w+ cause$/, '') : undefined;
    const who = busiest ? ` ${busiest.label} is busy only ${pct(busiest.busy, busiest.present)} of the hours they're there.` : '';
    answer = root ? `Not the work itself:${who} What holds it up: ${root.charAt(0).toLowerCase()}${root.slice(1)}` : `Nothing stands out: no one cause loses much time.${who}`;
  }
  return { answer, reasons: lines, reach };
}

// ---------------------------------------------------------------- Which supply is it most exposed to? (cover)

/**
 * For each bought item: if no more arrived from now (none on the shelf, none delivered), how long
 * until the order falls a whole unit behind where it would otherwise be? What's loaded in machines
 * and already made is the cover. Shortest first: the supply it's most exposed to.
 */
function cover(recipe: Recipe, world: World, inputs: TimedInput[]): Pick<Answer, 'answer' | 'reasons' | 'reach'> {
  const horizon = WEEK_AHEAD * DAY;
  const dt = 60;
  const raw = (w: World) => getNode(w, ids.order).stocks[recipe.deliver.item] ?? 0;
  const used = boughtItems(recipe).filter((i) => recipe.steps.some((s) => (s.uses?.[i.id] ?? 0) > 0));
  const reach = `Looked ${WEEK_AHEAD} days ahead, one run per supply against the run as it is, if nothing changes and the assumptions hold.`;
  if (used.length === 0) return { answer: 'Nothing bought is used.', reasons: [], reach };

  const due = (w: World, list: TimedInput[]) => {
    while (list.length && list[0]!.at <= w.time) w = applyInput(w, list.shift()!.input);
    return w;
  };
  const pending = ahead(inputs, world).sort((x, y) => x.at - y.at);

  // The run as it is: how many are done at each tick.
  const baseline: number[] = [];
  const basePending = [...pending];
  let b = world;
  for (let t = 0; t <= horizon; t += dt) {
    b = due(b, basePending);
    baseline.push(raw(b));
    b = step(b, dt, {}).world;
  }

  const results = used.map((item) => {
    const forcedPending = pending.filter((i) => !(i.input.type === 'receive' && i.input.stocks[item.id]));
    let f = applyInput(world, { type: 'patch', nodeId: ids.stock(item.id), patch: { stocks: { [item.id]: 0 } } });
    for (let k = 0, t = 0; t <= horizon; t += dt, k++) {
      f = due(f, forcedPending);
      if (raw(f) <= baseline[k]! - 1 + 1e-6) return { label: item.label, at: t as number | undefined };
      f = step(f, dt, {}).world;
    }
    return { label: item.label, at: undefined as number | undefined };
  });
  results.sort((x, y) => (x.at ?? Infinity) - (y.at ?? Infinity));

  const line = (x: (typeof results)[number]) =>
    x.at === undefined ? `${x.label}: covers at least ${WEEK_AHEAD} days.` : `${x.label}: the order falls behind after ${span(x.at)}.`;
  const first = results[0]!;
  const answer =
    first.at === undefined
      ? `None within ${WEEK_AHEAD} days: what's on hand and loaded covers a week of every supply.`
      : `The ${soft(first.label)}: if no more came from now, the order would fall behind after ${span(first.at)}.`;
  return { answer, reasons: results.map(line), reach };
}

function readyBy(
  recipe: Recipe,
  world: World,
  by: string,
  horizonDays: number,
  inputs: TimedInput[],
  count = recipe.deliver.quantity,
): Pick<Answer, 'answer' | 'reasons' | 'reach' | 'at' | 'ready'> {
  const deadline = worldTime(recipe, by, world.time);
  const target = count;
  const what = plural(soft(labelOf(recipe, recipe.deliver.item)));
  const howMany = target < recipe.deliver.quantity ? `${target} of the ${recipe.deliver.quantity} ${what} are` : `All ${target} ${what} are`;
  const complete = (w: World) => done(recipe, w) >= target;
  const window = Math.max(0, deadline - world.time);
  const r = until(world, {}, complete, { horizon: window, inputs: ahead(inputs, world) });
  const reach = `Looked to ${when(recipe, world, deadline)}${r.at === undefined ? ` and up to ${horizonDays} days beyond` : ''}, if nothing changes and the assumptions hold.`;

  if (r.at !== undefined) {
    const spare = window - r.at;
    return {
      answer: `Yes. ${howMany} done ${when(recipe, world, world.time + r.at)}, ${spare < 2 * DAY ? duration(spare) : `${Math.round(spare / DAY)} days`} before.`,
      reasons: [],
      reach,
      at: world.time + r.at,
      ready: true,
    };
  }
  // Not by then: how far it gets, why, and when it would be done.
  const byThen = done(recipe, r.world);
  const later = finish(recipe, r.world, horizonDays, inputs, target);
  const late = later.at === undefined ? '' : ` It would be done ${when(recipe, world, r.world.time + later.at)}, ${lateBy(deadline, r.world.time + later.at)} late.`;
  return {
    answer: `No. ${Math.min(byThen, target)} of ${target} ${what} are done by ${when(recipe, world, deadline)}.${late}`,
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
