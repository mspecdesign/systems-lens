/**
 * The plain vocabulary for describing a system from scratch, in the words a business already uses:
 * what you deliver, what goes into one, how each thing is made, who or what does the work and
 * when they're around, and what's on hand. No engine words. `compile` turns it into inputs.
 *
 * Times are written as people write them: "13h30m", "16h", "7m", "45s"; lead times as "10d" or
 * "6w". Clock times as "06:00".
 */
export interface Recipe {
  name: string;
  /** Anything worth knowing that the fields don't say. Notes are for people; they change nothing. */
  note?: string;
  /**
   * What "now" is, for schedules: day of the week and time of day. With a date ("2026-11-01"),
   * answers can say real dates; without one, they say "Thu 10:00, day 5".
   */
  now: { day: Day; time: string; date?: string };
  /** The order: which item, how many in total, how many are already done. */
  deliver: { item: string; quantity: number; done?: number };
  /** Everything that's counted: bought parts, materials, things made along the way. */
  items: Item[];
  /** How each made item is made. Listed in the order a person would prioritise their hands-on steps. */
  steps: Step[];
  people: Person[];
  machines: Machine[];
  /**
   * Values that were guessed rather than known. Every answer shows them, because which guess
   * matters is often the most useful thing to go and find out.
   */
  assumed?: Assumption[];
  /** Questions kept with the recipe, to be asked again whenever it's opened. */
  ask?: Question[];
}

/**
 * A question, as data: what's asked and what it's asked about. Times are written as a date
 * ("2026-12-12 08:00", needs `now.date`) or as the next weekday ("sat 08:00").
 */
export type Question =
  | { ask: 'finish'; count?: number }
  | { ask: 'ready-by'; by: string; count?: number }
  | { ask: 'runs-out'; item: string }
  | { ask: 'holding-up' }
  | { ask: 'limits' }
  | { ask: 'cover' }
  | { ask: 'order-by' }
  | { ask: 'critical' };

export const QUESTION_KINDS = ['finish', 'ready-by', 'runs-out', 'holding-up', 'limits', 'cover', 'order-by', 'critical'] as const;

/**
 * A guessed value, pointed at by where it lives: the list, the id (a step's id is the item it
 * makes), then the field. "items.petg.onHand", "steps.mid-plate-clean.work.time",
 * "people.shaun-workshop.around", "now.time".
 */
export interface Assumption {
  at: string;
  /** Why this value, in a few words. */
  note: string;
  /**
   * How far it might be out: the lowest and highest plausible values, written the way the field is.
   * Numbers for amounts ([14000, 20000]); durations and lead times as text (["4h", "8h"], ["4w", "8w"]);
   * clock times (["16:00", "19:00"]); dates (["2026-12-09", "2026-12-23"]).
   */
  range?: [number, number] | [string, string];
}

export type Day = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface Item {
  id: string;
  label?: string;
  note?: string;
  /** "g" for filament by weight; omit for counted parts. */
  unit?: string;
  onHand?: number;
  /** Where more comes from: how long an order takes to land, and what's already on order. */
  supply?: Supply;
}

export interface Supply {
  /** From ordering to having it on the shelf: "10d", "6w". Absent: not known yet. */
  leadTime?: string;
  /** Orders already placed, each landing at a written time ("2026-12-09", "wed 10:00"). */
  ordered?: { quantity: number; eta: string }[];
}

export interface Step {
  /** The item this step makes, one at a time. */
  makes: string;
  label?: string;
  note?: string;
  /** What one takes: item -> how many (or grams). */
  uses?: Record<string, number>;
  /** Hands-on: a person's time for each one made. */
  work?: { by: string; time: string };
  /** A machine job: how long one takes, where it stops for a person, and who that is. */
  job?: { time: string; holds?: string[]; attend: string };
}

export interface Person {
  id: string;
  label?: string;
  note?: string;
  /** When they're around to work and tend machines. */
  around: { days: Day[] | 'weekdays' | 'weekends' | 'every day'; from: string; to: string }[];
}

export interface Machine {
  id: string;
  label?: string;
  note?: string;
  /** The standing job it's on (a step that makes something), and how long the current one has left. */
  running?: { makes: string; left?: string };
}

const DAYS: Day[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** "13h30m" -> 48600. "7m", "45s", "1h0m36s" all work. */
export function seconds(text: string): number {
  const n = '(\\d+(?:\\.\\d+)?)';
  const m = new RegExp(`^\\s*(?:${n}\\s*w)?\\s*(?:${n}\\s*d)?\\s*(?:${n}\\s*h)?\\s*(?:${n}\\s*m)?\\s*(?:${n}\\s*s)?\\s*$`, 'i').exec(text);
  if (!m || !m.slice(1).some((x) => x !== undefined)) throw new Error(`Can't read the duration "${text}"`);
  const [w, d, h, min, s] = m.slice(1).map((x) => Number(x ?? 0));
  return w! * 7 * 86400 + d! * 86400 + h! * 3600 + min! * 60 + s!;
}

/**
 * Any written value as a number, so two can be compared: a number as itself, a duration or lead time
 * in seconds, a clock time in seconds into the day, a date or weekday as world time. Undefined if it
 * isn't any of those. `kind` says which, so a range's ends can be checked to be the same kind.
 */
export function measure(recipe: Pick<Recipe, 'now'>, value: unknown): { kind: 'number' | 'duration' | 'clock' | 'date'; value: number } | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? { kind: 'number', value } : undefined;
  if (typeof value !== 'string') return undefined;
  for (const [kind, read] of [
    ['duration', (v: string) => seconds(v)],
    ['clock', (v: string) => clockTime(v)],
    ['date', (v: string) => worldTime(recipe, v)],
  ] as const) {
    try {
      return { kind, value: read(value) };
    } catch {
      // Not this kind; try the next.
    }
  }
  return undefined;
}

/** "06:45" -> seconds into the day. */
export function clockTime(text: string): number {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(text);
  if (!m) throw new Error(`Can't read the time "${text}"`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60;
}

export function dayIndexes(days: Person['around'][number]['days']): number[] {
  if (days === 'every day') return [0, 1, 2, 3, 4, 5, 6];
  if (days === 'weekdays') return [0, 1, 2, 3, 4];
  if (days === 'weekends') return [5, 6];
  return days.map((d) => DAYS.indexOf(d));
}

export function dayIndex(day: Day): number {
  return DAYS.indexOf(day);
}

/**
 * A written time as world time (seconds since the recipe's "now"). A date needs the recipe's
 * `now.date`; a weekday means the next one at or after `from` (world time).
 */
export function worldTime(recipe: Pick<Recipe, 'now'>, text: string, from = 0): number {
  const start = clockTime(recipe.now.time);
  const dated = /^\s*(\d{4}-\d{2}-\d{2})(?:[ T]+(\d{1,2}:\d{2}))?\s*$/.exec(text);
  if (dated) {
    if (!recipe.now.date) throw new Error(`"${text}" is a date, but the recipe doesn't say what today's date is (now.date). Use a weekday, like "sat 08:00".`);
    const day = Date.parse(`${dated[1]}T00:00:00Z`);
    if (Number.isNaN(day)) throw new Error(`Can't read the date "${dated[1]}"`);
    return (day - Date.parse(`${recipe.now.date}T00:00:00Z`)) / 1000 + clockTime(dated[2] ?? '00:00') - start;
  }
  const weekday = /^\s*(mon|tue|wed|thu|fri|sat|sun)[a-z]*(?:\s+(\d{1,2}:\d{2}))?\s*$/i.exec(text);
  if (weekday) {
    const target = DAYS.indexOf(weekday[1]!.toLowerCase() as Day) * 86400 + clockTime(weekday[2] ?? '00:00');
    const week = 7 * 86400;
    const nowInWeek = (dayIndex(recipe.now.day) * 86400 + start + from) % week;
    return from + ((((target - nowInWeek) % week) + week) % week);
  }
  throw new Error(`Can't read "${text}" as a time. Write a date like "2026-12-12 08:00" or a weekday like "sat 08:00".`);
}
