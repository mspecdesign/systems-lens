import { describe, expect, it } from 'vitest';
import { getNode } from '@systems-lens/engine';
import { answer, build, compare, deliveries, orderBy, plural, progress, readRecipe, seconds, sensitivity, toOrder, type Recipe } from '../src';
import data from '../src/examples/control-panels.json';

const panels = readRecipe(data).recipe!;
const DAY = 86400;

describe('supply is part of the vocabulary', () => {
  it('lead times are written in days and weeks', () => {
    expect(seconds('10d')).toBe(10 * DAY);
    expect(seconds('6w')).toBe(42 * DAY);
    expect(seconds('1w2d')).toBe(9 * DAY);
  });

  it('the example reads cleanly, and its orders become deliveries at their ETAs', () => {
    expect(readRecipe(data).problems).toEqual([]);
    // Wed 2 Dec 08:00 to Wed 16 Dec 00:00.
    expect(deliveries(panels)).toEqual([{ at: 14 * DAY - 8 * 3600, input: { type: 'receive', nodeId: 'stock:enclosure', stocks: { enclosure: 4 } } }]);
  });

  it('says plainly what is wrong with a supply', () => {
    const bad = JSON.parse(JSON.stringify(data)) as Recipe;
    bad.items[1]!.supply = { leadTime: 'a while', ordered: [{ quantity: 4, eta: '2026-11-30' }] };
    expect(readRecipe(bad).problems).toEqual([
      { at: 'items.enclosure.supply.leadTime', message: `Can't read "a while" as a length of time. Write it like "13h30m", "7m" or "45s".` },
      { at: 'items.enclosure.supply.ordered.0.eta', message: "2026-11-30 is before now. If it has landed, add it to what's on hand." },
    ]);
  });

  it("progress counts what's on order against the shortfall", () => {
    expect(progress(panels, build(panels)).slice(2)).toEqual([
      'Waiting on enclosure: 2 on hand and 4 on order (next lands Wed 16 Dec) covers the 6 still needed.',
      'Short of controller: 1 on hand for 6 still needed (short 5).',
      'Short of relay: 20 on hand for 24 still needed (short 4).',
    ]);
    expect(toOrder(panels, build(panels)).map((o) => [o.item, o.quantity, o.leadTime])).toEqual([
      ['controller', 5, 42 * DAY],
      ['relay', 4, 5 * DAY],
    ]);
  });

  it('the enclosures on order land in every run: without them it stalls on enclosures, not controllers', { timeout: 60000 }, () => {
    const noOrder = JSON.parse(JSON.stringify(panels)) as Recipe;
    delete noOrder.items[1]!.supply!.ordered;
    noOrder.items[2]!.onHand = 6; // plenty of controllers, so enclosures are the only gap
    noOrder.items[3]!.onHand = 24;
    const stuck = answer(noOrder, build(noOrder), { ask: 'finish' });
    expect(stuck.reasons.join(' ')).toMatch(/enclosure stock has run out/);
    const withOrder = { ...noOrder, items: noOrder.items.map((i, k) => (k === 1 ? panels.items[1]! : i)) };
    expect(answer(withOrder, build(withOrder), { ask: 'finish' }).answer).toMatch(/^All 6 control panels are done \w{3} 1[6-9] Dec/);
  });
});

describe('when to order, and which part sets the date', () => {
  it('order by: the controller is already late; the relays have a date', { timeout: 60000 }, () => {
    const a = answer(panels, build(panels), { ask: 'order-by' });
    expect(a.question).toBe('When does each part need ordering by?');
    expect(a.answer).toBe('The controller is already late to order: order now.');
    expect(a.reasons[0]).toMatch(/^5 more controllers: already late\. Needed Wed 2 Dec \d\d:\d\d; ordered now, it lands Wed 13 Jan 08:00, \d+ days after\.$/);
    expect(a.reasons[1]).toMatch(/^4 more relays: order by \w{3} 1\d Dec \d\d:\d\d \(needed \w{3} 1\d Dec \d\d:\d\d\)\.$/);
    expect(a.reach).toMatch(/the lead times hold/);
  });

  it("order by counts what's already on order, whenever it lands: more is needed only beyond it", { timeout: 60000 }, () => {
    const some = JSON.parse(JSON.stringify(panels)) as Recipe;
    some.items[2]!.supply!.ordered = [{ quantity: 2, eta: '2026-12-09' }]; // 1 on hand + 2 coming
    const [first] = orderBy(panels, build(panels)).filter((o) => o.item === 'controller');
    const [later] = orderBy(some, build(some)).filter((o) => o.item === 'controller');
    expect(later!.quantity).toBe(3);
    expect(later!.neededAt!).toBeGreaterThan(first!.neededAt!); // the 4th controller, not the 2nd
  });

  it('plurals keep their brackets', () => {
    expect(plural('relay expansion (LOGO! DM8)')).toBe('relay expansions (LOGO! DM8)');
    expect(plural('enclosure')).toBe('enclosures');
    expect(plural('cable kits')).toBe('cable kits');
  });

  it('critical: the controller sets the finish date, by weeks', { timeout: 60000 }, () => {
    const a = answer(panels, build(panels), { ask: 'critical' });
    expect(a.answer).toMatch(/^The controller: everything's done \w{3} 1\d Jan \d\d:\d\d, and that's what it waits on\. Here now, it would be (2\d|3\d) days sooner\.$/);
    expect(a.reasons[0]).toBe("Assumes what's still short is ordered now: controller lands Wed 13 Jan 08:00; relay lands Mon 7 Dec 08:00.");
    expect(a.reasons).toContain('Enclosure here now: no sooner.');
  });

  it('a staged promise: how many by when', { timeout: 60000 }, () => {
    const a = answer(panels, build(panels), { ask: 'finish', count: 1 });
    expect(a.question).toBe('When will 1 of the 6 control panels be done?');
    expect(a.answer).toMatch(/^1 of the 6 control panels are done Wed 2 Dec/);
    expect(readRecipe({ ...panels, ask: [{ ask: 'finish', count: 7 }] }).problems).toEqual([{ at: 'ask.0.count', message: 'How many: a whole number from 1 to 6 (the order).' }]);
  });

  it('what-if: controllers found for Fri 18 Dec still leave the sixth short of relays', { timeout: 60000 }, () => {
    const controllers = { receive: 'controller', amount: 5, on: '2026-12-18' } as const;
    const c = compare(panels, { ask: 'finish' }, { changes: [controllers] });
    if ('problems' in c) throw new Error(JSON.stringify(c.problems));
    expect(c.base.answer).toMatch(/^Not within 90 days: it stalls at 1 of 6/);
    expect(c.changed.answer).toMatch(/^Not within 90 days: it stalls at 5 of 6/);
    expect(c.changed.reasons.join(' ')).toMatch(/relay stock has run out/);
    const both = compare(panels, { ask: 'finish' }, { changes: [controllers, { receive: 'relay', amount: 4, on: '2026-12-10' }] });
    if ('problems' in both) throw new Error(JSON.stringify(both.problems));
    expect(both.changed.answer).toMatch(/^All 6 control panels are done \w{3} (1[8-9]|2\d) Dec/);
  });

  it('what limits output, when it is neither the people nor the machines', { timeout: 60000 }, () => {
    const a = answer(panels, build(panels), { ask: 'limits' });
    expect(a.answer).toMatch(/^Not the work itself: The technician is busy only \d+% of the hours they're there\. What holds it up: the controller stock has run out\.?$/);
  });

  it('nothing to order once everything is covered', () => {
    const covered = JSON.parse(JSON.stringify(panels)) as Recipe;
    covered.items[2]!.onHand = 6;
    covered.items[3]!.onHand = 24;
    expect(answer(covered, build(covered), { ask: 'order-by' }).answer).toBe("Nothing more to order: what's on hand and on order covers the job.");
    expect(getNode(build(covered), 'stock:controller').stocks.controller).toBe(6);
  });
});

describe('ranges on durations, lead times, clock times and dates', () => {
  it('are checked: same kind as the value, lowest first', () => {
    const withRange = (range: unknown) => readRecipe({ ...panels, assumed: [{ at: 'items.controller.supply.leadTime', note: 'x', range }] }).problems;
    expect(withRange(['4w', '8w'])).toEqual([]);
    expect(withRange(['8w', '4w'])).toEqual([{ at: 'assumed.0.range', message: 'The lowest value comes first.' }]);
    expect(withRange([4, 8])).toEqual([{ at: 'assumed.0.range', message: `The range should be written like the value it's for ("6w").` }]);
    expect(withRange(['4w', '16:00'])[0]!.message).toMatch(/^A range is two values, lowest then highest/);
    const eta = readRecipe({ ...panels, assumed: [{ at: 'items.enclosure.supply.ordered.0.eta', note: 'x', range: ['2026-12-09', '2026-12-23'] }] });
    expect(eta.problems).toEqual([]);
  });

  it('are said plainly with the assumption', () => {
    expect(answer(panels, build(panels), { ask: 'holding-up' }).assumptions).toEqual([
      'Wire panel: time for each: 3h. Not timed yet; the first one will tell. Could be 2h to 4h.',
      "Controller: lead time: 6w. The distributor's usual; overseas stock over Christmas could be longer. Could be 4w to 8w.",
    ]);
  });

  it('which matters for the date: the controller lead time, by weeks, more than the wiring time', { timeout: 120000 }, () => {
    const s = sensitivity(panels, { ask: 'critical' });
    expect(s.tried.map((t) => t.at)).toEqual(['items.controller.supply.leadTime', 'steps.wired.work.time']);
    expect(s.tried[0]!.text).toMatch(/^4w: \w{3} \d+ \w{3} \d\d:\d\d; 8w: \w{3} \d+ \w{3} \d\d:\d\d\. It moves it (2\d|3\d) days\.$/);
    expect(s.tried[0]!.swing!).toBeGreaterThan(s.tried[1]!.swing!);
  });
});
