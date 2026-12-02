import { QUESTION_KINDS, clockTime, measure, seconds, worldTime, type Assumption, type Recipe } from './recipe';

/**
 * Something wrong with a recipe, said plainly, and where it is. `at` uses the same references as
 * assumptions ("steps.lower-housing.job.attend"), so a person, a form or a model can go straight
 * to it and fix it.
 */
export interface Problem {
  at: string;
  message: string;
}

export type Read = { recipe: Recipe; problems: [] } | { recipe?: undefined; problems: Problem[] };

const DAY_NAMES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_WORDS = ['weekdays', 'weekends', 'every day'];

/** Read a recipe from the text of a file: JSON, checked. */
export function readRecipeText(text: string): Read {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { problems: [{ at: '', message: `This isn't readable as a recipe file (JSON): ${e instanceof Error ? e.message : String(e)}` }] };
  }
  return readRecipe(data);
}

/**
 * Check that some data is a recipe that will build: every field the right kind, every time
 * readable, every name pointing at something that exists, nothing made from itself, and every
 * assumption pointing at a real value. Returns the recipe only if there's nothing wrong.
 */
export function readRecipe(data: unknown): Read {
  const problems: Problem[] = [];
  const say = (at: string, message: string) => problems.push({ at, message });

  if (!isObject(data)) return { problems: [{ at: '', message: 'A recipe is a set of named sections (a JSON object), starting with its name.' }] };
  const r = data as Record<string, unknown>;

  // ---------------------------------------------------------------- Shape: every field the right kind.
  text(r, 'name', 'name', say, true);
  text(r, 'note', 'note', say);

  if (!isObject(r.now)) say('now', 'Say when "now" is: { "day": "sun", "time": "14:00" }.');
  else {
    if (!DAY_NAMES.includes(r.now.day as string)) say('now.day', `The day should be one of ${DAY_NAMES.join(', ')}.`);
    clock(r.now.time, 'now.time', say);
    if (r.now.date !== undefined) {
      const date = typeof r.now.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.now.date) ? new Date(`${r.now.date}T00:00:00Z`) : undefined;
      if (!date || Number.isNaN(date.getTime())) say('now.date', `A date is written year-month-day, like "2026-11-01" (got ${JSON.stringify(r.now.date)}).`);
      else {
        const day = DAY_NAMES[(date.getUTCDay() + 6) % 7]!;
        if (DAY_NAMES.includes(r.now.day as string) && day !== r.now.day) say('now.day', `${r.now.date} is a ${day}, not a ${r.now.day}.`);
      }
    }
  }

  if (!isObject(r.deliver)) say('deliver', 'Say what the order delivers: { "item": "enclosure", "quantity": 100, "done": 18 }.');
  else {
    text(r.deliver, 'item', 'deliver.item', say, true);
    count(r.deliver.quantity, 'deliver.quantity', 'How many the order is for', say, true);
    count(r.deliver.done, 'deliver.done', 'How many are already done', say);
    if (typeof r.deliver.quantity === 'number' && typeof r.deliver.done === 'number' && r.deliver.done > r.deliver.quantity)
      say('deliver.done', `${r.deliver.done} done is more than the ${r.deliver.quantity} ordered.`);
  }

  const items = list(r, 'items', say);
  const steps = list(r, 'steps', say);
  const people = list(r, 'people', say);
  const machines = list(r, 'machines', say);

  const itemIds = ids(items, 'items', 'id', say);
  const personIds = ids(people, 'people', 'id', say);
  const machineIds = ids(machines, 'machines', 'id', say);
  const stepIds = ids(steps, 'steps', 'makes', say);

  items.forEach((i, n) => {
    const at = `items.${ref(i.id, n)}`;
    text(i, 'label', `${at}.label`, say);
    text(i, 'note', `${at}.note`, say);
    text(i, 'unit', `${at}.unit`, say);
    count(i.onHand, `${at}.onHand`, 'What is on hand', say);
    if (i.supply !== undefined) {
      if (!isObject(i.supply)) return say(`${at}.supply`, 'Supply is { "leadTime": "6w", "ordered": [{ "quantity": 4, "eta": "2026-12-09" }] }.');
      const supply = i.supply;
      if (supply.leadTime !== undefined) duration(supply.leadTime, `${at}.supply.leadTime`, say);
      if (supply.ordered !== undefined) {
        if (!Array.isArray(supply.ordered)) return say(`${at}.supply.ordered`, 'Orders are a list: [{ "quantity": 4, "eta": "2026-12-09" }].');
        supply.ordered.forEach((o, k) => {
          const w = `${at}.supply.ordered.${k}`;
          if (!isObject(o)) return say(w, 'Each order is { "quantity": 4, "eta": "2026-12-09" }.');
          count(o.quantity, `${w}.quantity`, 'How many are on order', say, true);
          if (typeof o.eta !== 'string') return say(`${w}.eta`, 'Say when it lands: "2026-12-09" or "wed 10:00".');
          try {
            if (isObject(r.now) && typeof r.now.time === 'string' && worldTime({ now: r.now } as Pick<Recipe, 'now'>, o.eta) < 0)
              say(`${w}.eta`, `${o.eta} is before now. If it has landed, add it to what's on hand.`);
          } catch (e) {
            say(`${w}.eta`, e instanceof Error ? e.message : String(e));
          }
        });
      }
    }
  });

  steps.forEach((s, n) => {
    const at = `steps.${ref(s.makes, n)}`;
    const name = typeof s.label === 'string' ? `"${s.label}"` : typeof s.makes === 'string' ? `making ${s.makes}` : `number ${n + 1}`;
    text(s, 'label', `${at}.label`, say);
    text(s, 'note', `${at}.note`, say);
    if (s.uses !== undefined) {
      if (!isObject(s.uses)) say(`${at}.uses`, `What one takes is a list of item and amount: { "petg": 560 }.`);
      else for (const [item, amount] of Object.entries(s.uses)) count(amount, `${at}.uses.${item}`, `How much ${item} one takes`, say, true);
    }
    const hasWork = s.work !== undefined;
    const hasJob = s.job !== undefined;
    if (hasWork === hasJob)
      say(at, `Step ${name} needs exactly one of "work" (hands-on: who, and how long one takes) or "job" (a machine job: how long, and who tends it).`);
    if (hasWork) {
      if (!isObject(s.work)) say(`${at}.work`, 'Hands-on work is { "by": "<person>", "time": "6m" }.');
      else {
        text(s.work, 'by', `${at}.work.by`, say, true);
        duration(s.work.time, `${at}.work.time`, say);
      }
    }
    if (hasJob) {
      if (!isObject(s.job)) say(`${at}.job`, 'A machine job is { "time": "13h30m", "attend": "<person>" }, with optional "holds".');
      else {
        const job = s.job;
        text(job, 'attend', `${at}.job.attend`, say, true);
        const total = duration(job.time, `${at}.job.time`, say);
        if (job.holds !== undefined) {
          if (!Array.isArray(job.holds)) say(`${at}.job.holds`, 'Hold points are a list of times into the job: ["7h", "12h"].');
          else
            job.holds.forEach((h, k) => {
              const t = duration(h, `${at}.job.holds.${k}`, say);
              if (t !== undefined && total !== undefined && t >= total)
                say(`${at}.job.holds.${k}`, `A hold point at ${h} comes after the job has finished (${job.time}).`);
            });
        }
      }
    }
  });

  people.forEach((p, n) => {
    const at = `people.${ref(p.id, n)}`;
    text(p, 'label', `${at}.label`, say);
    text(p, 'note', `${at}.note`, say);
    if (!Array.isArray(p.around) || p.around.length === 0) {
      say(`${at}.around`, 'Say when they are around: [{ "days": "weekdays", "from": "09:00", "to": "17:00" }].');
      return;
    }
    p.around.forEach((a, k) => {
      const w = `${at}.around.${k}`;
      if (!isObject(a)) return say(w, 'Each window is { "days": "weekdays", "from": "09:00", "to": "17:00" }.');
      const daysOk =
        DAY_WORDS.includes(a.days as string) || (Array.isArray(a.days) && a.days.length > 0 && a.days.every((d) => DAY_NAMES.includes(d as string)));
      if (!daysOk) say(`${w}.days`, `Days are "weekdays", "weekends", "every day", or a list like ["mon", "wed"].`);
      const from = clock(a.from, `${w}.from`, say);
      const to = clock(a.to, `${w}.to`, say);
      if (from !== undefined && to !== undefined && to <= from) say(w, `${a.to} is not after ${a.from}. A window can't run past midnight yet: split it in two.`);
    });
  });

  machines.forEach((m, n) => {
    const at = `machines.${ref(m.id, n)}`;
    text(m, 'label', `${at}.label`, say);
    text(m, 'note', `${at}.note`, say);
    if (m.running !== undefined) {
      if (!isObject(m.running)) say(`${at}.running`, 'What it is running is { "makes": "<item>", "left": "7h48m" }.');
      else {
        text(m.running, 'makes', `${at}.running.makes`, say, true);
        if (m.running.left !== undefined) duration(m.running.left, `${at}.running.left`, say);
      }
    }
  });

  // ---------------------------------------------------------------- References: every name points at something.
  const known = new Set(itemIds);
  const deliverItem = isObject(r.deliver) && typeof r.deliver.item === 'string' ? r.deliver.item : undefined;
  if (deliverItem !== undefined) known.add(deliverItem);
  const options = (names: Iterable<string>) => {
    const all = [...names];
    return all.length ? ` Known: ${all.join(', ')}.` : '';
  };

  if (deliverItem !== undefined && !stepIds.includes(deliverItem)) say('deliver.item', `Nothing makes "${deliverItem}": add a step that makes it.`);

  steps.forEach((s, n) => {
    const at = `steps.${ref(s.makes, n)}`;
    if (typeof s.makes === 'string' && !known.has(s.makes)) say(`${at}.makes`, `"${s.makes}" isn't one of the items.${options(itemIds)}`);
    if (isObject(s.uses))
      for (const item of Object.keys(s.uses)) {
        if (!known.has(item)) say(`${at}.uses.${item}`, `"${item}" isn't one of the items.${options(itemIds)}`);
        if (item === s.makes) say(`${at}.uses.${item}`, `A step can't use the thing it makes.`);
      }
    const who = isObject(s.work) ? s.work.by : isObject(s.job) ? s.job.attend : undefined;
    const field = isObject(s.work) ? 'work.by' : 'job.attend';
    if (typeof who === 'string' && !personIds.includes(who)) say(`${at}.${field}`, `There's no person "${who}".${options(personIds)}`);
  });

  machines.forEach((m, n) => {
    const makes = isObject(m.running) ? m.running.makes : undefined;
    if (typeof makes !== 'string') return;
    const step = steps.find((s) => s.makes === makes);
    const at = `machines.${ref(m.id, n)}.running.makes`;
    if (!step) say(at, `No step makes "${makes}".${options(stepIds)}`);
    else if (step.job === undefined) say(at, `"${makes}" is made by hand ("work"), not as a machine job, so a machine can't run it.`);
  });

  const jobSteps = steps.filter((s) => s.job !== undefined).map((s) => s.makes as string);
  for (const item of jobSteps)
    if (!machines.some((m) => isObject(m.running) && m.running.makes === item))
      say(`steps.${item}.job`, `No machine is running "${item}", so it will never be made. Put a machine on it ("running": { "makes": "${item}" }).`);

  const circle = findCircle(steps);
  if (circle) say(`steps.${circle[0]}`, `The steps go round in a circle: ${circle[0]} needs ${circle.slice(1).join(', which needs ')}.`);

  // ---------------------------------------------------------------- Assumptions point at real values.
  if (r.assumed !== undefined) {
    if (!Array.isArray(r.assumed)) say('assumed', 'Assumptions are a list: [{ "at": "items.petg.onHand", "note": "about 5 kg loaded" }].');
    else
      r.assumed.forEach((a, k) => {
        const at = `assumed.${k}`;
        if (!isObject(a)) return say(at, 'Each assumption is { "at": "<where>", "note": "<why>" }.');
        if (!text(a, 'note', `${at}.note`, say, true)) return;
        if (typeof a.at !== 'string') return say(`${at}.at`, 'Say where the guessed value is, such as "items.petg.onHand".');
        if (lookup(r, a.at) === undefined) say(`${at}.at`, `"${a.at}" doesn't point at a value in this recipe.`);
        if (a.range !== undefined) {
          // Two values of the same kind as the one guessed: numbers, durations, clock times or dates.
          const now = isObject(r.now) ? ({ now: r.now } as Pick<Recipe, 'now'>) : undefined;
          const ends = Array.isArray(a.range) && a.range.length === 2 && now ? a.range.map((v) => measure(now, v)) : [];
          const current = now ? measure(now, lookup(r, a.at)) : undefined;
          if (ends.length !== 2 || !ends[0] || !ends[1] || ends[0].kind !== ends[1].kind)
            say(`${at}.range`, 'A range is two values, lowest then highest, written like the value: [14000, 20000], ["4h", "8h"], ["16:00", "19:00"] or ["2026-12-09", "2026-12-23"].');
          else if (current && current.kind !== ends[0].kind) say(`${at}.range`, `The range should be written like the value it's for (${JSON.stringify(lookup(r, a.at))}).`);
          else if (ends[0].value > ends[1].value) say(`${at}.range`, 'The lowest value comes first.');
        }
      });
  }

  // ---------------------------------------------------------------- Questions kept with the recipe.
  if (r.ask !== undefined) {
    const bought = itemIds.filter((i) => !stepIds.includes(i) && i !== deliverItem);
    if (!Array.isArray(r.ask)) say('ask', 'Questions are a list: [{ "ask": "finish" }, { "ask": "runs-out", "item": "petg" }].');
    else
      r.ask.forEach((q, k) => {
        const at = `ask.${k}`;
        if (!isObject(q) || !QUESTION_KINDS.includes(q.ask as never))
          return say(at, `Each question says what it asks: "ask" is one of ${QUESTION_KINDS.join(', ')}.`);
        if (q.ask === 'ready-by') {
          if (typeof q.by !== 'string') return say(`${at}.by`, 'Say ready by when: "2026-12-12 08:00" or "sat 08:00".');
          try {
            if (isObject(r.now) && typeof r.now.time === 'string' && worldTime({ now: r.now } as Pick<Recipe, 'now'>, q.by) < 0)
              say(`${at}.by`, `${q.by} is before now.`);
          } catch (e) {
            say(`${at}.by`, e instanceof Error ? e.message : String(e));
          }
        }
        if (q.ask === 'runs-out' && (typeof q.item !== 'string' || !bought.includes(q.item)))
          say(`${at}.item`, `"Runs out" asks about something bought: one of ${bought.join(', ') || '(none)'}.`);
        if ((q.ask === 'finish' || q.ask === 'ready-by') && q.count !== undefined) {
          const total = isObject(r.deliver) && typeof r.deliver.quantity === 'number' ? r.deliver.quantity : Infinity;
          if (typeof q.count !== 'number' || !Number.isInteger(q.count) || q.count < 1 || q.count > total)
            say(`${at}.count`, `How many: a whole number from 1 to ${total} (the order).`);
        }
      });
  }

  return problems.length ? { problems } : { recipe: data as unknown as Recipe, problems: [] };
}

/**
 * The value an assumption's `at` points at: the list, then an id (a step's id is what it makes),
 * then fields or positions. Undefined if there's nothing there.
 */
export function lookup(recipe: unknown, at: string): unknown {
  const [section, ...rest] = at.split('.');
  if (!isObject(recipe) || section === undefined) return undefined;
  let here: unknown = recipe[section];
  if (Array.isArray(here) && rest.length > 0) {
    const key = section === 'steps' ? 'makes' : 'id';
    const id = rest.shift()!;
    here = here.find((x) => isObject(x) && x[key] === id);
  }
  for (const part of rest) {
    if (Array.isArray(here)) here = here[Number(part)];
    else if (isObject(here)) here = here[part];
    else return undefined;
  }
  return here;
}

/** The assumptions that bear on a given place, for showing beside an answer. */
export function assumptionsAt(recipe: Recipe, prefix: string): Assumption[] {
  return (recipe.assumed ?? []).filter((a) => a.at === prefix || a.at.startsWith(`${prefix}.`));
}

// ---------------------------------------------------------------- Helpers

type Say = (at: string, message: string) => void;
type Obj = Record<string, unknown>;

function isObject(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function ref(id: unknown, index: number): string {
  return typeof id === 'string' && id ? id : String(index);
}

function text(o: Obj, key: string, at: string, say: Say, required = false): boolean {
  const v = o[key];
  if (v === undefined) {
    if (required) say(at, `"${key}" is missing.`);
    return !required;
  }
  if (typeof v !== 'string' || (required && v.trim() === '')) {
    say(at, `"${key}" should be some text.`);
    return false;
  }
  return true;
}

function count(v: unknown, at: string, what: string, say: Say, required = false) {
  if (v === undefined) {
    if (required) say(at, `${what} is missing.`);
    return;
  }
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) say(at, `${what} should be a number, zero or more (got ${JSON.stringify(v)}).`);
}

function duration(v: unknown, at: string, say: Say): number | undefined {
  if (typeof v !== 'string') {
    say(at, `A length of time is written like "13h30m", "7m" or "45s" (got ${JSON.stringify(v)}).`);
    return undefined;
  }
  try {
    return seconds(v);
  } catch {
    say(at, `Can't read "${v}" as a length of time. Write it like "13h30m", "7m" or "45s".`);
    return undefined;
  }
}

function clock(v: unknown, at: string, say: Say): number | undefined {
  try {
    if (typeof v !== 'string') throw new Error();
    const t = clockTime(v);
    if (t > 24 * 3600) throw new Error();
    return t;
  } catch {
    say(at, `A time of day is written like "06:00" or "16:30" (got ${JSON.stringify(v)}).`);
    return undefined;
  }
}

function list(r: Obj, key: string, say: Say): Obj[] {
  const v = r[key];
  if (v === undefined) return []; // an empty section is fine: a recipe with no machines has no "machines"
  if (!Array.isArray(v)) {
    say(key, `"${key}" should be a list ([ ... ]).`);
    return [];
  }
  return v.filter((x, n) => {
    if (isObject(x)) return true;
    say(`${key}.${n}`, `Each entry in "${key}" should be a set of named fields ({ ... }).`);
    return false;
  });
}

function ids(entries: Obj[], section: string, key: string, say: Say): string[] {
  const seen: string[] = [];
  entries.forEach((e, n) => {
    const id = e[key];
    if (typeof id !== 'string' || id.trim() === '') return say(`${section}.${n}.${key}`, `Each entry in "${section}" needs a "${key}".`);
    if (seen.includes(id))
      return say(`${section}.${id}`, section === 'steps' ? `Two steps make "${id}". Keep one.` : `"${id}" appears twice in "${section}".`);
    seen.push(id);
  });
  return seen;
}

/** A chain of items each made from the next that comes back to where it started, if there is one. */
function findCircle(steps: Obj[]): string[] | undefined {
  const uses = new Map<string, string[]>();
  for (const s of steps) if (typeof s.makes === 'string' && isObject(s.uses)) uses.set(s.makes, Object.keys(s.uses));
  const done = new Set<string>();
  const visit = (item: string, path: string[]): string[] | undefined => {
    const loop = path.indexOf(item);
    if (loop >= 0) return [...path.slice(loop), item];
    if (done.has(item)) return undefined;
    for (const next of uses.get(item) ?? []) {
      if (next === item) continue; // reported on its own
      const found = visit(next, [...path, item]);
      if (found) return found;
    }
    done.add(item);
    return undefined;
  };
  for (const item of uses.keys()) {
    const found = visit(item, []);
    if (found) return found;
  }
  return undefined;
}
