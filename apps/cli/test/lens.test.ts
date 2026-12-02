import { describe, expect, it } from 'vitest';
import panels from '../../../packages/authoring/src/examples/control-panels.json';
import dust from '../../../packages/authoring/src/examples/dust-ranger.json';
import { lens, parseChanges, parseQuestion } from '../src/lens';

// Files the command line can "read": the examples, and a broken copy.
const broken = JSON.parse(JSON.stringify(panels));
broken.steps[1].work.by = 'sam';
const files: Record<string, string> = {
  'panels.json': JSON.stringify(panels),
  'dust.json': JSON.stringify(dust),
  'broken.json': JSON.stringify(broken),
  'notjson.json': '{ name: oops',
};
const run = (...argv: string[]) =>
  lens(argv, (p) => {
    if (!(p in files)) throw new Error('no file');
    return files[p]!;
  });

describe('lens on the command line', () => {
  it('helps with no arguments, and says when a command or file is wrong', () => {
    expect(run().out).toMatch(/^lens: ask a described system questions/);
    expect(run('frobnicate', 'panels.json')).toMatchObject({ code: 2, out: expect.stringMatching(/^"frobnicate" isn't a command/) });
    expect(run('check', 'missing.json')).toEqual({ out: "Can't read missing.json.", code: 2 });
  });

  it('check: OK, or the problems in plain words with where they are', () => {
    expect(run('check', 'panels.json')).toEqual({ out: 'panels.json: OK. "Control panel build" will build.', code: 0 });
    expect(run('check', 'broken.json')).toEqual({ out: `broken.json: one thing to fix.\n  steps.wired.work.by: There's no person "sam". Known: tech.`, code: 1 });
    expect(run('check', 'notjson.json').code).toBe(1);
    expect(JSON.parse(run('check', 'broken.json', '--json').out)).toEqual({ ok: false, problems: [{ at: 'steps.wired.work.by', message: `There's no person "sam". Known: tech.` }] });
  });

  it('status: progress, areas, assumptions', () => {
    const { out } = run('status', 'panels.json');
    expect(out).toContain('Short of controller: 1 on hand for 6 still needed (short 5).');
    expect(out).toContain('By area:');
    expect(out).toContain('Assumed:');
  });

  it('ask: a question written on the command line, answered with its reasons and reach', { timeout: 60000 }, () => {
    const { out, code } = run('ask', 'panels.json', 'order-by');
    expect(code).toBe(0);
    expect(out).toMatch(/^When does each part need ordering by\?\n {2}The controller is already late to order: order now\./);
    expect(out).toMatch(/Rests on 2 assumptions:/);
    expect(out).toMatch(/Asked Wed 2 Dec 08:00\. Looked up to 180 days ahead/);
  });

  it('ask: bad questions get the same plain words as a file would', () => {
    expect(run('ask', 'panels.json', 'runs-out:panel')).toEqual({ out: '"Runs out" asks about something bought: one of enclosure, controller, relay, cable.', code: 2 });
    expect(run('ask', 'panels.json', 'finish:9')).toEqual({ out: 'How many: a whole number from 1 to 6 (the order).', code: 2 });
    expect(run('ask', 'panels.json', 'soon').out).toMatch(/"ask" is one of finish, ready-by/);
  });

  it('compare: a delivery as a what-if', { timeout: 60000 }, () => {
    const { out, code } = run('compare', 'panels.json', 'finish', '--receive', 'controller:5@2026-12-18', '--receive', 'relay:4@2026-12-10');
    expect(code).toBe(0);
    expect(out).toMatch(/^When will all 6 control panels be done\?\n\nWith: 5 controllers arrive Fri 18 Dec; 4 relays arrive Thu 10 Dec\n=> Done \w{3} \d+ Dec \d\d:\d\d with the change; not within reach without it\./);
  });

  it('matter: which assumptions move the answer', { timeout: 120000 }, () => {
    const { out } = run('matter', 'dust.json', 'runs-out:petg');
    expect(out).toMatch(/^1\. PETG filament on hand, 14\.0 kg to 20\.0 kg\. 14\.0 kg: Thu 5 Nov/);
    expect(out).toMatch(/Not tried \(no range given\):/);
  });
});

describe('writing questions and changes', () => {
  const recipe = JSON.parse(files['panels.json']!);
  it('reads every kind of question', () => {
    expect(parseQuestion('finish', recipe)).toEqual({ q: { ask: 'finish' } });
    expect(parseQuestion('finish:4', recipe)).toEqual({ q: { ask: 'finish', count: 4 } });
    expect(parseQuestion('ready-by:2026-12-24 12:00', recipe)).toEqual({ q: { ask: 'ready-by', by: '2026-12-24 12:00' } });
    expect(parseQuestion('ready-by:fri 15:30#2', recipe)).toEqual({ q: { ask: 'ready-by', by: 'fri 15:30', count: 2 } });
    expect(parseQuestion('runs-out:relay', recipe)).toEqual({ q: { ask: 'runs-out', item: 'relay' } });
    expect(parseQuestion('{"ask":"critical"}', recipe)).toEqual({ q: { ask: 'critical' } });
  });
  it('reads changes', () => {
    expect(parseChanges(['--set', 'items.relay.onHand=24', '--receive', 'controller:5@mon 10:00'])).toEqual({
      list: [
        { set: 'items.relay.onHand', to: 24 },
        { receive: 'controller', amount: 5, on: 'mon 10:00' },
      ],
    });
    expect(parseChanges(['--set', 'steps.wired.work.time=2h30m'])).toEqual({ list: [{ set: 'steps.wired.work.time', to: '2h30m' }] });
    expect(parseChanges(['--frob'])).toEqual({ problem: 'Expected --set <place>=<value> or --receive <item>:<amount>@<when>, got "--frob".' });
  });
});
