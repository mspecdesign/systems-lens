import { describe, expect, it } from 'vitest';
import { applyInput, step, type World } from '@systems-lens/engine';
import { answer, build, cuttingBoards, dustRanger, filamentDelivery, phrase, readRecipe, whys, worldTime, type Recipe } from '../src';

const boards = build(cuttingBoards);
const withTimber = (w: World) => applyInput(w, { type: 'receive', nodeId: 'stock:plank', stocks: { plank: 4 } });

describe('written times', () => {
  it('a date counts from the recipe date, a weekday from the moment asked', () => {
    // Boards start Thu 3 Dec 18:00.
    expect(worldTime(cuttingBoards, '2026-12-12 08:00')).toBe(8 * 86400 + 14 * 3600);
    expect(worldTime(cuttingBoards, 'sat 08:00')).toBe(86400 + 14 * 3600);
    expect(worldTime(cuttingBoards, 'thu 18:00')).toBe(0);
    expect(worldTime(cuttingBoards, 'sat 08:00', 3 * 86400)).toBe(8 * 86400 + 14 * 3600); // asked on Sunday: the next Saturday
    expect(() => worldTime(cuttingBoards, 'soonish')).toThrow(/Can't read "soonish" as a time/);
  });
});

describe('questions kept in a recipe are checked', () => {
  const problems = (ask: unknown) => readRecipe({ ...cuttingBoards, ask }).problems;
  it('accepts the examples', () => {
    expect(cuttingBoards.ask).toHaveLength(2);
    expect(dustRanger.ask).toHaveLength(3);
  });
  it('says what is wrong', () => {
    expect(problems([{ ask: 'when' }])[0]!.message).toMatch(/"ask" is one of finish, ready-by, runs-out, holding-up, limits, cover/);
    expect(problems([{ ask: 'runs-out', item: 'board' }])[0]).toEqual({ at: 'ask.0.item', message: `"Runs out" asks about something bought: one of plank, oil.` });
    expect(problems([{ ask: 'ready-by', by: '2026-12-01' }])[0]).toEqual({ at: 'ask.0.by', message: '2026-12-01 is before now.' });
    const undated: Recipe = { ...cuttingBoards, now: { day: 'thu', time: '18:00' } };
    expect(readRecipe({ ...undated, ask: [{ ask: 'ready-by', by: '2026-12-12' }] }).problems[0]!.message).toMatch(/doesn't say what today's date is/);
  });
});

describe('every answer carries its reasons, its assumptions and its reach', () => {
  it('ready by the market? No: the timber runs short, and it says why', { timeout: 60000 }, () => {
    const a = answer(cuttingBoards, boards, { ask: 'ready-by', by: '2026-12-12 08:00' });
    expect(a.question).toBe('Will all 40 cutting boards be ready by Sat 12 Dec 08:00?');
    expect(a.answer).toMatch(/^No\. 2\d of 40 cutting boards are done by Sat 12 Dec 08:00\.$/);
    // A real 5 Whys: each step says what it's short of, once.
    expect(a.reasons).toEqual([
      'Problem: Oil and buff has run out of sanded board.',
      '1. Why? Sand has run out of routed board.',
      '2. Why? CNC router has run out of rough blank.',
      '3. Why? Cut blanks has run out of hardwood plank.',
      '4. Why? The hardwood plank stock has run out.   <- root cause',
    ]);
    expect(a.assumptions).toHaveLength(3);
    expect(a.asOf).toBe('Thu 3 Dec 18:00');
    expect(a.reach).toMatch(/^Looked to Sat 12 Dec 08:00 and up to 90 days beyond, if nothing changes and the assumptions hold\.$/);
  });

  it('with the timber: yes, and by how much', { timeout: 60000 }, () => {
    const a = answer(cuttingBoards, withTimber(boards), { ask: 'ready-by', by: '2026-12-12 08:00' });
    expect(a.answer).toMatch(/^Yes\. All 40 cutting boards are done \w{3} \d+ Dec \d\d:\d\d, .+ before\.$/);
  });

  it('too tight a deadline: no, and when it would be done', { timeout: 60000 }, () => {
    const a = answer(cuttingBoards, withTimber(boards), { ask: 'ready-by', by: 'sat 08:00' });
    expect(a.answer).toMatch(/^No\. \d+ of 40 cutting boards are done by Sat 5 Dec 08:00\. It would be done \w{3} \d+ Dec \d\d:\d\d, .+ late\.$/);
  });

  it('when do the planks run out?', { timeout: 60000 }, () => {
    const a = answer(cuttingBoards, boards, { ask: 'runs-out', item: 'plank' });
    expect(a.question).toBe('When does the hardwood plank run out?');
    expect(a.answer).toMatch(/^It runs out \w{3} \d+ Dec \d\d:\d\d \(.+ from now\), 4 short of what the order still needs\.$/);
    expect(a.reasons[0]).toBe('6 on hand now; 10 still needed for the order.');
  });

  it('enough oil: it does not run out', { timeout: 60000 }, () => {
    expect(answer(cuttingBoards, withTimber(boards), { ask: 'runs-out', item: 'oil' }).answer).toBe(`It doesn't run out: there's enough for the rest of the order.`);
  });

  it('the PETG runs out in four to eight days if nothing arrives, as Shaun estimated', { timeout: 60000 }, () => {
    const w = build(dustRanger);
    const a = answer(dustRanger, w, { ask: 'runs-out', item: 'petg' });
    const day = Number(/It runs out \w{3} (\d+) Nov/.exec(a.answer)?.[1]);
    expect(day).toBeGreaterThanOrEqual(5);
    expect(day).toBeLessThanOrEqual(9);
    expect(a.reasons[1]).toMatch(/^Used at about \d+\.\d kg a day until then\.$/);
    // With the 60 kg in now, it's still short (58.4 kg needed, 60 kg arrives: it only just covers it).
    expect(answer(dustRanger, applyInput(w, filamentDelivery(0).input), { ask: 'runs-out', item: 'petg' }).answer).toMatch(/doesn't run out/);
  });

  it("what's holding it up: the whys from the step that delivers, or nothing", () => {
    expect(answer(cuttingBoards, boards, { ask: 'holding-up' }).answer).toMatch(/^Oil and buff/);
    let w = withTimber(boards);
    for (let t = 0; t < 30 * 86400 && answer(cuttingBoards, w, { ask: 'holding-up' }).answer !== 'Nothing: the order is complete.'; t += 3600)
      for (let k = 0; k < 60; k++) w = step(w, 60, {}).world;
    expect(answer(cuttingBoards, w, { ask: 'holding-up' }).answer).toBe('Nothing: the order is complete.');
  });

  it('a person away reads as away, with when they are back', () => {
    let w = build(dustRanger);
    for (let t = 0; t < 2 * 86400; t += 60) w = step(w, 60, {}).world; // Tue 14:00: the other workshop is shut
    expect(whys(w, 'bench:mid-plate-clean')).toEqual([
      'Problem: Clean up mid plate has run out of mid plate (cut).',
      '1. Why? Laser cut mid plate is waiting for Shaun (other workshop).',
      "2. Why? Shaun (other workshop) isn't there (back Wed 09:00).   <- root cause",
    ]);
  });

  it('phrases every kind of question', () => {
    expect(phrase(dustRanger, { ask: 'finish' })).toBe('When will all 100 enclosures be done?');
    expect(phrase(dustRanger, { ask: 'holding-up' })).toBe("What's holding the order up right now?");
  });
});
