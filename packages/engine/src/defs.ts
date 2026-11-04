import type { Model, Node, World } from './types';

export const DAY = 86400;
export const WEEK = 7 * DAY;

/**
 * The model in force for this world: the given model's definitions with the world's own `defs`
 * merged over them (a world's definitions win). Callbacks come from the model.
 */
export function resolve(world: World, model: Model): Model {
  const d = world.defs;
  if (!d) return model;
  return {
    ...model,
    quantities: { ...model.quantities, ...d.quantities },
    types: { ...model.types, ...d.types },
    tasks: { ...model.tasks, ...d.tasks },
  };
}

/** Whether a node is present at a world time, by its schedule. No schedule means always present. */
export function present(world: World, node: Node | undefined, time: number): boolean {
  if (!node?.schedule) return true;
  const t = (((world.clock ?? 0) + time) % WEEK + WEEK) % WEEK;
  const day = Math.floor(t / DAY);
  const second = t % DAY;
  return node.schedule.some((w) => w.days.includes(day) && second >= w.from && second < w.to);
}
