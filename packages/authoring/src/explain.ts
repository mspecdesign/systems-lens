import { DAY, WEEK, getNode, present, toWhys, trace, type Why, type World } from '@systems-lens/engine';

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function label(world: World, nodeId: string): string {
  const l = world.nodes.find((n) => n.id === nodeId)?.attrs.label;
  return typeof l === 'string' ? l : nodeId;
}

/** Lower-case the first letter for use mid-sentence, unless it starts an acronym ("PETG"). */
const soft = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** How a node reads in a sentence: a pile is "the PETG filament stock", anything else its label. */
function called(world: World, nodeId: string): string {
  const node = world.nodes.find((n) => n.id === nodeId);
  return node?.type === 'pile' ? `the ${soft(label(world, nodeId))} stock` : label(world, nodeId);
}

function noun(world: World, quantity: string | undefined): string {
  if (!quantity) return 'it';
  return soft(world.defs?.quantities?.[quantity]?.label ?? quantity);
}

/** "3 h 20 min", "45 min". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "Mon 06:00": a world time as day of the week and clock time. */
export function clock(world: World, time: number): string {
  const t = ((((world.clock ?? 0) + time) % WEEK) + WEEK) % WEEK;
  const day = Math.floor(t / DAY);
  const s = Math.floor(t % DAY);
  return `${WEEKDAYS[day]} ${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
}

/** When a node is next present, at or after now (searched minute by minute over a week). */
export function nextPresent(world: World, nodeId: string): number | undefined {
  const node = getNode(world, nodeId);
  for (let t = world.time; t < world.time + WEEK; t += 60) if (present(world, node, t)) return t;
  return undefined;
}

function sentence(world: World, why: Why, previous?: Why): string {
  const { crumb, toward } = why;
  if (crumb.kind === 'link') {
    const link = world.links.find((l) => l.id === crumb.id);
    const from = link ? called(world, link.from) : crumb.id;
    const to = link ? called(world, link.to) : crumb.id;
    if (crumb.reason === 'flow') {
      return toward === 'downstream' ? `${capital(to)} isn't taking any more ${noun(world, crumb.quantity)}.` : `Nothing is arriving from ${from}.`;
    }
    return `The route from ${from} to ${to} is ${crumb.reason === 'closed' ? 'cut back' : 'shut'}.`;
  }

  const name = called(world, crumb.id);
  const pile = world.nodes.find((n) => n.id === crumb.id)?.type === 'pile';
  const whose = previous?.crumb.id === crumb.id ? 'Its' : `${capital(name)}'s`;
  switch (crumb.reason) {
    case 'full':
      return `${capital(name)} is backed up with ${noun(world, crumb.quantity)}.`;
    case 'empty':
      if (crumb.quantity?.startsWith('time:')) {
        // A person's time: they're away, or busy elsewhere. Say who, not "run out of their time".
        const person = `person:${crumb.quantity.slice('time:'.length)}`;
        if (crumb.id !== person) return `${capital(name)} is waiting for ${label(world, person)}.`;
        if (present(world, getNode(world, person), world.time)) return `${capital(name)} has no time to spare.`;
        const back = nextPresent(world, person);
        return `${capital(name)} isn't there${back === undefined ? '' : ` (back ${clock(world, back)})`}.`;
      }
      return crumb.quantity?.startsWith('wo:')
        ? `There are no more ${noun(world, crumb.quantity.slice(3))} to make for this order.`
        : pile
          ? `${capital(name)} has run out.`
          : `${capital(name)} has run out of ${noun(world, crumb.quantity)}.`;
    case 'held':
      return `${capital(name)} is paused at a hold point, waiting for someone.`;
    case 'absent': {
      const back = nextPresent(world, crumb.id);
      return `${capital(name)} isn't there${back === undefined ? '' : ` (back ${clock(world, back)})`}.`;
    }
    case 'busy':
      return `${capital(name)} is still on the job (${duration(crumb.value ?? 0)} left).`;
    case 'stopped':
      return `${capital(name)} has stopped.`;
    case 'set':
      return `${capital(name)} was stopped directly.`;
    case 'level':
      return `${whose} ${noun(world, crumb.quantity)} reached its limit.`;
    case 'faster':
      return `${whose} ${noun(world, crumb.quantity)} is building ${(crumb.factor ?? 1).toFixed(1)}x faster than rated.`;
    case 'reading':
      return `${whose} ${crumb.param} is ${crumb.value}.`;
    default:
      return `${capital(name)} was signalled to stop.`;
  }
}

/**
 * 5 Whys for any node in an authored world, in plain words from its own labels. Empty if nothing's
 * wrong. Each link in the chain is said once: a step that's short of an input, not also "nothing is
 * arriving" and "the stock in between has run out". The problem and the root cause always stay.
 */
export function whys(world: World, id: string): string[] {
  const steps = toWhys(world, trace(world, {}, id));
  if (!steps) return [];
  const all = [steps.problem, ...steps.whys];
  const nextNode = (i: number) => all.slice(i + 1).find((w) => w.crumb.kind === 'node');
  const kept = all.filter((why, i) => {
    if (i === 0 || i === all.length - 1) return true;
    const { crumb } = why;
    if (crumb.kind === 'link') return crumb.reason !== 'flow'; // "nothing arriving": the next step says it better
    if (crumb.reason === 'empty' && world.nodes.find((n) => n.id === crumb.id)?.type === 'pile') return false; // a stock in between
    return nextNode(i)?.crumb.id !== crumb.id; // the same node again: keep what it's short of, not what it makes
  });
  const [problem, ...rest] = kept;
  const lines = [`Problem: ${sentence(world, problem!)}`];
  rest.forEach((why, i) => {
    const previous = i === 0 ? problem : rest[i - 1];
    const end = i === rest.length - 1 ? '   <- root cause' : '';
    lines.push(`${i + 1}. Why? ${sentence(world, why, previous)}${end}`);
  });
  return lines;
}
