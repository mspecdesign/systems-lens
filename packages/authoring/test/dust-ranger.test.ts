import { describe, expect, it } from 'vitest';
import { applyInput, createWorld, getNode, step, trace, until, validate, type TimedInput, type World } from '@systems-lens/engine';
import { build, compile, dustRanger, filamentDelivery, ids, requirements, seconds, type Recipe } from '../src';

const DAY = 86400;
// Continuous bench work leaves floating-point dust: 99.9999999 is done.
const finished = (w: World) => (getNode(w, ids.order).stocks.enclosure ?? 0) >= 100 - 1e-6;
const plentyOfFilament: TimedInput = { at: 0, input: { type: 'receive', nodeId: ids.stock('petg'), stocks: { petg: 500000 } } };
const finishDay = (r: Recipe, inputs: TimedInput[] = [plentyOfFilament]) => {
  const { at } = until(build(r), {}, finished, { horizon: 60 * DAY, inputs });
  return at === undefined ? undefined : at / DAY;
};

describe('the plain vocabulary', () => {
  it('reads times the way people write them', () => {
    expect(seconds('13h30m')).toBe(48600);
    expect(seconds('16h')).toBe(57600);
    expect(seconds('7m')).toBe(420);
    expect(seconds('7h0m36s')).toBe(25236);
    expect(() => seconds('soon')).toThrow(/Can't read/);
  });
});

describe('requirements (MRP): what is left to make and what to buy', () => {
  it('nets the order down the bill of materials against what is on hand and already printing', () => {
    const { make, buy } = requirements(dustRanger);
    // 82 to go; 22 lids on hand and 2 printing; 13 lowers on hand and 3 printing.
    expect(make).toMatchObject({ enclosure: 82, 'upper-housing': 58, 'lower-housing': 66, 'mid-plate': 69, 'window-retainer': 69 });
    expect(buy.petg).toEqual({ need: 58 * 560 + 66 * 650, onHand: 17000, short: 58 * 560 + 66 * 650 - 17000 });
    expect(buy['hardware-kit']!.short).toBe(0);
  });

  it('the 60 kg on order only just covers it', () => {
    const { buy } = requirements(dustRanger);
    expect(60000 - buy.petg!.short).toBeGreaterThan(0);
    expect(60000 - buy.petg!.short).toBeLessThan(650 * 3); // less than three failed lower housings of margin
  });
});

describe('building the order from nothing', () => {
  it('is only ordinary inputs, applied to an empty world, and the result is valid', () => {
    const inputs = compile(dustRanger);
    expect(new Set(inputs.map((i) => i.type))).toEqual(new Set(['setClock', 'define', 'addNode', 'addLink', 'setGrouping', 'dispatch']));
    const world = inputs.reduce(applyInput, createWorld({ seed: 1, nodes: [], links: [] }));
    expect(validate(world, {})).toEqual([]);
  });

  it('the recipe and the world it makes are pure data', () => {
    const fromJson = JSON.parse(JSON.stringify(dustRanger)) as Recipe;
    expect(build(fromJson)).toEqual(build(dustRanger));
  });

  it('starts with the printers where the screen says they are, and work orders for the rest', () => {
    const w = build(dustRanger);
    expect(getNode(w, ids.machine('h2d-4')).task).toMatchObject({ kind: 'lower-housing', remaining: seconds('1h57m'), started: true });
    expect(getNode(w, ids.plan).stocks['wo:lower-housing']).toBe(66);
  });
});

describe('asking the order the real questions', () => {
  it('when do the printers run out of filament, if nothing arrives?', { timeout: 60000 }, () => {
    const printers = ['h2d-1', 'h2d-2', 'h2d-3', 'h2d-4', 'h2s-1'].map(ids.machine);
    const outOfFilament = (w: World) =>
      (getNode(w, ids.stock('petg')).stocks.petg ?? 0) < 560 &&
      printers.some((id) => getNode(w, id).task?.started === false && (getNode(w, id).stocks.petg ?? 0) < 560);
    const { at } = until(build(dustRanger), {}, outOfFilament, { horizon: 30 * DAY });
    expect(at! / DAY).toBeGreaterThan(4); // Shaun's own estimate: the middle or end of next week
    expect(at! / DAY).toBeLessThan(8);
    expect(finishDay(dustRanger, [])).toBeUndefined(); // and without the 60 kg, the order never finishes
  });

  it('a delivery a week out costs about a day; two weeks out costs over a week', { timeout: 60000 }, () => {
    const unlimited = finishDay(dustRanger)!;
    expect(unlimited).toBeGreaterThan(25);
    expect(unlimited).toBeLessThan(40);
    // With the 60 kg a week out, it finishes Wed 2 Dec: the day the real order finished.
    const week = finishDay(dustRanger, [filamentDelivery(7)])!;
    expect(week - unlimited).toBeGreaterThan(0.5);
    expect(week - unlimited).toBeLessThan(2);
    expect(Math.floor(week)).toBe(30);
    expect(finishDay(dustRanger, [filamentDelivery(14)])!).toBeGreaterThan(unlimited + 5);
  });

  it('two printers on lids and three on lowers beats moving one either way', { timeout: 60000 }, () => {
    const assign = (lids: number): Recipe => ({
      ...dustRanger,
      machines: dustRanger.machines.map((m, i) => {
        const makes = i < lids ? 'upper-housing' : 'lower-housing';
        return { ...m, running: { makes, ...(m.running?.makes === makes ? { left: m.running.left! } : {}) } };
      }),
    });
    const asIs = finishDay(dustRanger)!;
    expect(finishDay(assign(1))!).toBeGreaterThan(asIs);
    expect(finishDay(assign(3))!).toBeGreaterThan(asIs);
  });

  it('a lower housing paused at a hold point is waiting for Shaun', { timeout: 60000 }, () => {
    let w = build(dustRanger);
    const lowers = ['h2d-3', 'h2d-4', 'h2s-1'].map(ids.machine);
    const paused = (x: World) => lowers.find((id) => getNode(x, id).task?.waiting === 'attendant' && getNode(x, id).task!.remaining > 0);
    for (let t = 0; t < 3 * DAY && !paused(w); t += 60) w = step(w, 60, {}).world;
    const held = paused(w)!;
    expect(trace(w, {}, held)).toEqual([
      { kind: 'node', id: held, reason: 'held' },
      { kind: 'node', id: ids.person('shaun-home'), reason: 'absent' },
    ]);
  });
});

describe('hands-on work runs at full speed', () => {
  // A 6-minute step, one person there 07:00-15:30, starting Wed 08:00: 7.5 h is 75 made.
  const one: Recipe = {
    name: 'One step',
    now: { day: 'wed', time: '08:00' },
    deliver: { item: 'h', quantity: 500 },
    items: [{ id: 'h' }, { id: 'c', onHand: 1000 }],
    steps: [{ makes: 'h', uses: { c: 1 }, work: { by: 'tech', time: '6m' } }],
    people: [{ id: 'tech', around: [{ days: 'weekdays', from: '07:00', to: '15:30' }] }],
    machines: [],
  };
  for (const dt of [60, 300]) {
    it(`at ${dt / 60}-minute ticks`, () => {
      let w = build(one);
      for (let t = 0; t < 7.5 * 3600; t += dt) w = step(w, dt, {}).world;
      expect(getNode(w, ids.order).stocks.h).toBeGreaterThan(72); // the first tick or two only fills the buffers
      expect(getNode(w, ids.order).stocks.h).toBeLessThanOrEqual(75 + 1e-6);
    });
  }
});
