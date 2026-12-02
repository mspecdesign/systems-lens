import { readRecipe } from '../check';
import type { Recipe } from '../recipe';
import data from './control-panels.json';

/** A made-up example (see its note): a supply-bound build, for the app and tests. */
export const controlPanels: Recipe = (() => {
  const read = readRecipe(data);
  if (!read.recipe) throw new Error(`The control panels recipe has problems:\n${read.problems.map((p) => `${p.at}: ${p.message}`).join('\n')}`);
  return read.recipe;
})();
