import { readRecipe } from '../check';
import type { Recipe } from '../recipe';
import data from './cutting-boards.json';

/** An example order, not a real one (see its note): a second, unrelated recipe for the app and tests. */
export const cuttingBoards: Recipe = (() => {
  const read = readRecipe(data);
  if (!read.recipe) throw new Error(`The cutting boards recipe has problems:\n${read.problems.map((p) => `${p.at}: ${p.message}`).join('\n')}`);
  return read.recipe;
})();
