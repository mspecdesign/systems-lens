import { describe, expect, it } from 'vitest';
import { assumptions, build, dustRanger, filamentDelivery, finish, materials, place, progress, readRecipe, when, type Recipe } from '../src';
import boards from '../src/examples/cutting-boards.json';
import { applyInput } from '@systems-lens/engine';

const cuttingBoards = readRecipe(boards).recipe!;

describe('any recipe can say where it stands', () => {
  it('the cutting boards example is a valid recipe that builds', () => {
    expect(readRecipe(boards).problems).toEqual([]);
    expect(build(cuttingBoards).nodes.length).toBeGreaterThan(5);
  });

  it('dates are real when the recipe has one, and weekday plus day number when not', () => {
    const w = build(dustRanger);
    expect(when(dustRanger, w)).toBe('Sun 1 Nov 14:00');
    expect(when(dustRanger, w, 3 * 86400 + 600)).toBe('Wed 4 Nov 14:10');
    const undated: Recipe = { ...cuttingBoards, now: { day: 'thu', time: '18:00' } };
    expect(when(undated, build(undated), 86400 * 2)).toBe('Sat 18:00, day 3');
  });

  it('progress: done, still to make, and what is short', () => {
    const lines = progress(cuttingBoards, build(cuttingBoards));
    expect(lines[0]).toBe('0 of 40 cutting boards done.');
    expect(lines[1]).toBe('Still to make: 40 x sanded board, 40 x routed board, 40 x rough blank.');
    // 40 blanks at four to a plank is 10 planks; 6 on hand.
    expect(lines[2]).toBe('Short of hardwood plank: 6 on hand for 10 still needed (short 4).');
  });

  it('amounts keep small numbers apart and show weights in kg', () => {
    expect(assumptions(dustRanger)[1]).toBe(
      'PETG filament on hand: 17.0 kg. About 5 kg loaded across 11 part-used spools, on top of the 12 kg new. Could be 14.0 kg to 20.0 kg.',
    );
  });

  it('materials count what is anywhere, including loaded in machines', () => {
    const petg = materials(dustRanger, build(dustRanger)).find((m) => m.item === 'petg')!;
    expect(petg.onHand).toBe(17000);
    expect(petg.need).toBe(58 * 560 + 66 * 650);
  });

  it('assumptions read plainly, with their value and range', () => {
    expect(place(dustRanger, 'items.petg.onHand')).toBe('PETG filament on hand');
    expect(place(dustRanger, 'steps.mid-plate.uses.sheet')).toBe('Laser cut mid plate: sheet for mid plates and retainers for each');
    expect(assumptions(cuttingBoards)).toEqual([
      'Cut blanks: hardwood plank for each: 0.25. Four blanks from a plank, if the timber is clean. Could be 0.25 to 0.34.',
      'Sand: time for each: 12m. Not timed yet; a guess from the last batch.',
      'Alex: hours: sat 08:00 to 16:00. Saturdays, if nothing else comes up.',
    ]);
  });
});

describe('when will it be done?', () => {
  it('a short order stalls, and says how far it gets and why', { timeout: 60000 }, () => {
    const f = finish(cuttingBoards, build(cuttingBoards), 30);
    expect(f.at).toBeUndefined();
    expect(f.stuckAt).toBe(24); // 6 planks, 4 blanks each
    expect(f.text).toBe('Not within 30 days: it stalls at 24 of 40 cutting boards.');
    expect(f.whys.join('\n')).toMatch(/hardwood plank stock has run out/);
  });

  it('with the timber, it gives a date', { timeout: 60000 }, () => {
    const w = applyInput(build(cuttingBoards), { type: 'receive', nodeId: 'stock:plank', stocks: { plank: 4 } });
    const f = finish(cuttingBoards, w, 30);
    expect(f.at).toBeGreaterThan(0);
    expect(f.text).toMatch(/^All 40 cutting boards are done \w{3} \d+ Dec \d\d:\d\d \(\d+ days from now\)\.$/);
  });

  it('the Dust Ranger order, with the 60 kg landing within a week, finishes around early December', { timeout: 60000 }, () => {
    const f = finish(dustRanger, applyInput(build(dustRanger), filamentDelivery(0).input), 60);
    expect(f.text).toMatch(/^All 100 enclosures are done \w{3} (2[5-9]|30) Nov|^All 100 enclosures are done \w{3} [1-9] Dec/);
  });
});
