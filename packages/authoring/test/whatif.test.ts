import { describe, expect, it } from 'vitest';
import { applyChanges, compare, cuttingBoards, describeChange, dustRanger, sensitivity, type Comparison } from '../src';

const timber = { receive: 'plank', amount: 4, on: 'sat 09:00' } as const;
const ok = (c: Comparison | { problems: unknown[] }) => {
  if ('problems' in c) throw new Error(JSON.stringify(c.problems));
  return c;
};

describe('changes are data, checked like a recipe', () => {
  it('a value set by its place, and a delivery at a written time', () => {
    const a = applyChanges(cuttingBoards, [{ set: 'steps.sanded.work.time', to: '8m' }, timber]);
    expect(a.problems).toEqual([]);
    expect(a.recipe!.steps.find((s) => s.makes === 'sanded')!.work!.time).toBe('8m');
    expect(cuttingBoards.steps.find((s) => s.makes === 'sanded')!.work!.time).toBe('12m'); // the original is untouched
    expect(a.inputs).toEqual([{ at: 86400 + 15 * 3600, input: { type: 'receive', nodeId: 'stock:plank', stocks: { plank: 4 } } }]);
  });

  it('says plainly what is wrong with a change', () => {
    expect(applyChanges(dustRanger, [{ set: 'items.petg.onHand', to: 'lots' }, { receive: 'enclosure', amount: 1, on: 'mon' }]).problems).toEqual([
      { at: 'changes.0', message: 'PETG filament on hand is a number; got "lots".' },
      { at: 'changes.1', message: `"enclosure" isn't an item that's kept in stock.` },
    ]);
    expect(applyChanges(cuttingBoards, [{ set: 'steps.sanded.work.time', to: 'quick' }]).problems[0]!.message).toMatch(/^With the change: Can't read "quick"/);
    expect(applyChanges(cuttingBoards, [{ receive: 'plank', amount: 4, on: '2026-12-01' }]).problems).toEqual([{ at: 'changes.0', message: '2026-12-01 is before now.' }]);
  });

  it('describes a change in words', () => {
    expect(describeChange(dustRanger, { set: 'items.petg.onHand', to: 20000 })).toBe('PETG filament on hand: 17.0 kg -> 20.0 kg');
    expect(describeChange(dustRanger, { receive: 'petg', amount: 60000, on: '2026-11-09 10:00' })).toBe('60.0 kg PETG filament arrives Mon 9 Nov 10:00');
  });
});

describe('what-if is two runs side by side, from the same start', () => {
  it('more timber on Saturday makes the market', { timeout: 60000 }, () => {
    const c = ok(compare(cuttingBoards, { ask: 'ready-by', by: '2026-12-12 08:00' }, { changes: [timber] }));
    expect(c.changes).toEqual(['4 hardwood planks arrive Sat 5 Dec 09:00']);
    expect(c.base.answer).toMatch(/^No\. 24 of 40/);
    expect(c.changed.answer).toMatch(/^Yes\./);
    expect(c.difference).toMatch(/^Ready in time with the change \(done \w{3} \d+ Dec \d\d:\d\d\); not without it\.$/);
  });

  it('faster sanding brings the finish forward, and says by how much', { timeout: 60000 }, () => {
    const base = { changes: [timber] };
    const quicker = { changes: [timber, { set: 'steps.sanded.work.time', to: '8m' }] };
    const a = ok(compare(cuttingBoards, { ask: 'finish' }, base)).changed.at!;
    const b = ok(compare(cuttingBoards, { ask: 'finish' }, quicker)).changed.at!;
    expect(b).toBeLessThan(a);
  });

  it('three more kilograms of PETG on hand lasts about a day longer', { timeout: 60000 }, () => {
    const c = ok(compare(dustRanger, { ask: 'runs-out', item: 'petg' }, { changes: [{ set: 'items.petg.onHand', to: 20000 }] }));
    expect(c.difference).toMatch(/^Runs out 2\d h( \d+ min)? later with the change\.$/);
  });

  it('the 60 kg landing Mon 9 Nov finishes the order around 3 Dec (it was done 2 Dec)', { timeout: 120000 }, () => {
    const c = ok(compare(dustRanger, { ask: 'finish' }, { changes: [{ receive: 'petg', amount: 60000, on: '2026-11-09 10:00' }] }));
    expect(c.changed.answer).toMatch(/^All 100 enclosures are done \w{3} ([2-4]) Dec/);
    expect(c.difference).toMatch(/^Done \w{3} \d+ Dec \d\d:\d\d with the change; not within reach without it\.$/);
  });
});

describe('which assumptions matter', () => {
  it('tries each ranged assumption at both ends, biggest mover first', { timeout: 120000 }, () => {
    const s = sensitivity(dustRanger, { ask: 'runs-out', item: 'petg' });
    expect(s.tried.map((t) => t.at)).toEqual(['items.petg.onHand', 'steps.mid-plate.uses.sheet', 'steps.window-retainer.uses.sheet']);
    expect(s.tried[0]!.text).toMatch(/^14\.0 kg: Thu 5 Nov \d\d:\d\d; 20\.0 kg: Sat 7 Nov \d\d:\d\d\. It moves it \d+ h( \d+ min)?\.$/);
    expect(s.tried[1]!.text).toMatch(/It makes no difference\.$/);
    expect(s.untried).toContain('Clean up mid plate: time for each');
  });

  it('a range that never gets there at either end says so', { timeout: 60000 }, () => {
    const s = sensitivity(cuttingBoards, { ask: 'finish' });
    expect(s.tried[0]!.text).toMatch(/It doesn't get there at either end\.$/);
  });
});
