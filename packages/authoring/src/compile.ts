import { applyInput, createWorld, type Defs, type Input, type LinkSpec, type NodeSpec, type World } from '@systems-lens/engine';
import { clockTime, dayIndex, dayIndexes, seconds, type Recipe } from './recipe';
import { requirements } from './requirements';

/** Node ids the compiler gives things, so tools and tests can find them. */
export const ids = {
  stock: (item: string) => `stock:${item}`,
  station: (item: string) => `bench:${item}`,
  person: (id: string) => `person:${id}`,
  machine: (id: string) => `machine:${id}`,
  time: (person: string) => `time:${person}`,
  workOrders: (item: string) => `wo:${item}`,
  plan: 'plan',
  order: 'order',
};

/** Items move between piles, benches and machines freely; capacity is never the limit on a short walk. */
const CARRY = 1000;
/**
 * A person's time can't be banked for long: ten minutes. It must hold at least two ticks' worth:
 * each tick moves only what was held when it began, so a buffer of one tick fills on one tick and
 * blocks the person on the next, and hands-on work runs at half speed. Ten minutes covers ticks up
 * to five minutes long.
 */
const TIME_BUFFER = 600;

/**
 * Turn a recipe into the inputs that build it from an empty world: definitions first, then nodes,
 * links, the stakeholder grouping, and the jobs machines are on. Nothing here is special: they're
 * the same inputs the manager hub would send one at a time.
 *
 * What it builds, in stocks-and-flows terms:
 * - every counted item gets a pile (a stock node), except the delivered item, which goes to the order;
 * - a hands-on step is a bench whose process uses its items plus the person's time;
 * - a machine step is a job on each machine running it: it consumes its items when it starts,
 *   pauses at its holds until the person is around, and waits for them to unload it;
 * - a person is a node producing their time while they're around, sent to their benches in step order.
 */
export function compile(recipe: Recipe): Input[] {
  const items = new Map(recipe.items.map((i) => [i.id, i]));
  const deliver = recipe.deliver.item;
  const where = (item: string) => (item === deliver ? ids.order : ids.stock(item));
  const { make } = requirements(recipe);
  const wo = ids.workOrders;
  const inputs: Input[] = [];

  inputs.push({ type: 'setClock', clock: dayIndex(recipe.now.day) * 86400 + clockTime(recipe.now.time) });

  const defs: Defs = { quantities: {}, types: { pile: {}, order: {}, machine: {}, plan: {} }, tasks: {} };
  for (const item of recipe.items) defs.quantities![item.id] = { ...(item.label ? { label: item.label } : {}), ...(item.unit ? { unit: item.unit } : {}) };
  if (!items.has(deliver)) defs.quantities![deliver] = {};
  for (const p of recipe.people) {
    defs.quantities![ids.time(p.id)] = { label: `${p.label ?? p.id}'s time`, unit: 's', perishable: true };
    defs.types![`person:${p.id}`] = { processes: [{ id: 'work', rate: 'rate', outputs: { [ids.time(p.id)]: 1 } }] };
  }
  // Work orders: one is used up for each item made, so nothing is made beyond what the order still needs.
  for (const s of recipe.steps) defs.quantities![wo(s.makes)] = { label: `Work orders: ${items.get(s.makes)?.label ?? s.makes}` };
  for (const s of recipe.steps) {
    if (s.work) {
      defs.types![`bench:${s.makes}`] = {
        processes: [
          {
            id: s.makes,
            rate: 'rate',
            inputs: { ...s.uses, [ids.time(s.work.by)]: seconds(s.work.time), [wo(s.makes)]: 1 },
            outputs: { [s.makes]: 1 },
          },
        ],
      };
    }
    if (s.job) defs.tasks![s.makes] = { consume: { ...s.uses, [wo(s.makes)]: 1 }, produce: { [s.makes]: 1 } };
  }
  inputs.push({ type: 'define', defs });

  const nodes: NodeSpec[] = [];
  const links: LinkSpec[] = [];
  const members: Record<string, string> = {};
  const flow = (from: string, to: string, quantity: string, capacity = CARRY) => links.push({ kind: 'flow', from, to, quantity, capacity });

  for (const item of recipe.items) {
    if (item.id === deliver) continue;
    nodes.push({ id: ids.stock(item.id), type: 'pile', attrs: { label: item.label ?? item.id }, stocks: { [item.id]: item.onHand ?? 0 } });
    members[ids.stock(item.id)] = 'stores';
  }
  nodes.push({
    id: ids.plan,
    type: 'plan',
    attrs: { label: 'Work orders still to make' },
    stocks: Object.fromEntries(recipe.steps.map((s) => [wo(s.makes), make[s.makes] ?? 0])),
  });
  members[ids.plan] = 'stores';
  nodes.push({
    id: ids.order,
    type: 'order',
    attrs: { label: `${recipe.name}: ${recipe.deliver.quantity} x ${items.get(deliver)?.label ?? deliver}` },
    stocks: { [deliver]: recipe.deliver.done ?? 0 },
    limits: { [deliver]: recipe.deliver.quantity },
  });

  for (const p of recipe.people) {
    nodes.push({
      id: ids.person(p.id),
      type: `person:${p.id}`,
      attrs: { label: p.label ?? p.id },
      params: { rate: 1 },
      limits: { [ids.time(p.id)]: TIME_BUFFER },
      schedule: p.around.map((a) => ({ days: dayIndexes(a.days), from: clockTime(a.from), to: clockTime(a.to) })),
    });
    members[ids.person(p.id)] = 'bench';
  }

  // Hands-on steps, in priority order: the person's time goes to the first bench that can use it.
  for (const s of recipe.steps) {
    if (!s.work) continue;
    const bench = ids.station(s.makes);
    const limits: Record<string, number> = { [ids.time(s.work.by)]: TIME_BUFFER, [s.makes]: 2, [wo(s.makes)]: 2 };
    for (const [item, n] of Object.entries(s.uses ?? {})) limits[item] = n * 2;
    nodes.push({ id: bench, type: `bench:${s.makes}`, attrs: { label: s.label ?? s.makes }, params: { rate: 1 }, limits });
    members[bench] = 'bench';
    for (const item of Object.keys(s.uses ?? {})) flow(ids.stock(item), bench, item);
    flow(ids.person(s.work.by), bench, ids.time(s.work.by), 1);
    flow(ids.plan, bench, wo(s.makes));
    flow(bench, where(s.makes), s.makes);
  }

  // Machines, and the jobs they're standing on.
  const jobs: Input[] = [];
  for (const m of recipe.machines) {
    const node = ids.machine(m.id);
    const step = m.running ? recipe.steps.find((s) => s.makes === m.running!.makes && s.job) : undefined;
    if (m.running && !step) throw new Error(`Machine ${m.id} is running "${m.running.makes}", which no machine step makes`);
    const limits: Record<string, number> = {};
    for (const [item, n] of Object.entries(step?.uses ?? {})) limits[item] = n; // one job's worth waits at the machine
    if (step) limits[wo(step.makes)] = 1;
    nodes.push({ id: node, type: 'machine', attrs: { label: m.label ?? m.id }, limits });
    members[node] = 'machines';
    if (!step?.job) continue;
    for (const item of Object.keys(step.uses ?? {})) flow(ids.stock(item), node, item);
    flow(ids.plan, node, wo(step.makes));
    flow(node, where(step.makes), step.makes);
    jobs.push({
      type: 'dispatch',
      nodeId: node,
      task: {
        kind: step.makes,
        duration: seconds(step.job.time),
        ...(m.running?.left ? { remaining: seconds(m.running.left) } : {}),
        ...(step.job.holds ? { holds: step.job.holds.map(seconds) } : {}),
        attend: ids.person(step.job.attend),
        repeat: true,
      },
    });
  }

  for (const node of nodes) inputs.push({ type: 'addNode', node });
  for (const link of links) inputs.push({ type: 'addLink', link });
  inputs.push({
    type: 'setGrouping',
    grouping: {
      id: 'workshop',
      label: 'The workshop',
      groups: [
        { id: 'job', label: recipe.name },
        { id: 'machines', label: 'Machines', parent: 'job' },
        { id: 'bench', label: 'Bench work', parent: 'job' },
        { id: 'stores', label: 'Stores and work in progress', parent: 'job' },
      ],
      // The order sits outside the job, so "the job" is measured by what it delivers to it.
      members,
    },
  });
  inputs.push(...jobs);
  return inputs;
}

/** Build a recipe from nothing: an empty world, then every compiled input, in order. */
export function build(recipe: Recipe, seed = 1): World {
  return compile(recipe).reduce(applyInput, createWorld({ seed, nodes: [], links: [] }));
}
