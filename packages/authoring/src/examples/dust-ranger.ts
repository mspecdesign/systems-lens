import type { Input } from '@systems-lens/engine';
import { readRecipe } from '../check';
import { ids } from '../compile';
import type { Recipe } from '../recipe';
import data from './dust-ranger.json';

/**
 * Essential Dynamics: the Dust Ranger enclosure order, as it stood on Sunday afternoon, 1 Nov 2026.
 * The recipe is a document (`dust-ranger.json`): notes and assumptions are in it, not here.
 */
export const dustRanger: Recipe = (() => {
  const read = readRecipe(data);
  if (!read.recipe) throw new Error(`The Dust Ranger recipe has problems:\n${read.problems.map((p) => `${p.at}: ${p.message}`).join('\n')}`);
  return read.recipe;
})();

/** The 60 kg of PETG on order, landing a given number of days from now: a scheduled input for `until` or `advance`. */
export function filamentDelivery(daysFromNow: number): { at: number; input: Input } {
  return { at: daysFromNow * 86400, input: { type: 'receive', nodeId: ids.stock('petg'), stocks: { petg: 60000 } } };
}
