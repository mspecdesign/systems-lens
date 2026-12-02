import { describe, expect, it } from 'vitest';
import { applyInput, step } from '@systems-lens/engine';
import { answer, areas, build, cuttingBoards, dustRanger, filamentDelivery, readRecipe } from '../src';

describe('what limits output: where the time goes', () => {
  it("Dust Ranger: the printers lose most to waiting for Shaun, and it's his hours, not his workload", { timeout: 60000 }, () => {
    const a = answer(dustRanger, applyInput(build(dustRanger), filamentDelivery(0).input), { ask: 'limits' });
    expect(a.question).toBe('What limits output?');
    expect(a.answer).toMatch(/^The machines spend \d+% of their time waiting for Shaun \(home\)\. That's the biggest loss\. It's when Shaun \(home\) is there, not how busy/);
    // The lower-housing printers spend only about half their time printing (found on 1 Nov).
    const h2d3 = a.reasons.find((r) => r.startsWith('H2D 3:'))!;
    expect(Number(/running (\d+)%/.exec(h2d3)![1])).toBeGreaterThan(35);
    expect(Number(/running (\d+)%/.exec(h2d3)![1])).toBeLessThan(65);
    expect(h2d3).toMatch(/paused for Shaun \(home\) \d+%/);
    // The other workshop's hour a day is fully used: that chain runs at its limit.
    expect(a.reasons).toContain('Shaun (other workshop): there 5 h of the 7.0 days; hands-on work takes 100% of that.');
    expect(a.reach).toBe('Looked 7 days ahead, if nothing changes and the assumptions hold.');
  });

  it('without the filament, PETG shows up as a loss too', { timeout: 60000 }, () => {
    const a = answer(dustRanger, build(dustRanger), { ask: 'limits' });
    expect(a.reasons.find((r) => r.startsWith('H2D 1:'))).toMatch(/waiting for PETG filament \d+%/);
  });

  it('is checked like any question kept in a recipe', () => {
    expect(readRecipe({ ...cuttingBoards, ask: [{ ask: 'limits' }, { ask: 'cover' }] }).problems).toEqual([]);
  });
});

describe('which supply is it most exposed to: cover, shortest first', () => {
  it('Dust Ranger: the hardware kit and window pairs cover days; the loaded PETG covers the week', { timeout: 60000 }, () => {
    const a = answer(dustRanger, build(dustRanger), { ask: 'cover' });
    expect(a.answer).toMatch(/^The hardware kit \(bolts, screws, washers, nylocs\): if no more came from now, the order would fall behind after (\d\.\d days|\d+ h( \d+ min)?)\.$/);
    expect(a.reasons).toContain('PETG filament: covers at least 7 days.');
    expect(a.reasons.findIndex((r) => r.startsWith('PETG'))).toBeGreaterThan(a.reasons.findIndex((r) => r.startsWith('Window and mirror pair')));
  });
});

describe('by area: the group summaries, naming what needs attention', () => {
  it('a printer paused for Shaun is named, with why, under machines', { timeout: 60000 }, () => {
    let w = build(dustRanger);
    for (let t = 0; t < 2 * 86400; t += 60) w = step(w, 60, {}).world; // Tue 14:00: Shaun's at work
    const lines = areas(w);
    expect(lines.map((l) => l.split(':')[0])).toEqual(['Machines', 'Bench work', 'Stores and work in progress']);
    expect(lines[0]).toMatch(/^Machines: \d+ needing attention/);
    expect(lines[0]).toContain("3 of them (H2D 3; H2D 4; H2S 1): Shaun (home) isn't there (back Tue 16:00)");
    // Members sharing a root cause share one line.
    expect(lines[2]).toMatch(/^Stores and work in progress: 4 needing attention/);
    expect(lines[2]).toContain("4 of them (mid plate (cut); mid plate, cleaned up; mid plate, hardware fitted; window retainer (cut)): Shaun (other workshop) isn't there (back Wed 09:00)");
  });
});
