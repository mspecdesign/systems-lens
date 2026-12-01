import { describe, expect, it } from 'vitest';
import { assumptionsAt, build, dustRanger, lookup, readRecipe, readRecipeText, type Recipe } from '../src';
import data from '../src/examples/dust-ranger.json';

/** A deep copy of the Dust Ranger recipe to break on purpose. */
const copy = (): Recipe => JSON.parse(JSON.stringify(dustRanger)) as Recipe;
const problemsWith = (change: (r: Recipe) => void) => {
  const r = copy();
  change(r);
  return readRecipe(r).problems;
};

describe('a recipe is a document', () => {
  it('the Dust Ranger order reads cleanly from its file and builds', () => {
    const read = readRecipe(data);
    expect(read.problems).toEqual([]);
    expect(build(read.recipe!).nodes.length).toBeGreaterThan(10);
  });

  it('says plainly when a file is not JSON at all', () => {
    const { problems } = readRecipeText('{ name: Dust Ranger');
    expect(problems).toHaveLength(1);
    expect(problems[0]!.message).toMatch(/isn't readable as a recipe file/);
  });

  it('an almost empty file gets a list of what is missing, not a crash', () => {
    const { problems } = readRecipe({});
    expect(problems.map((p) => p.at)).toEqual(['name', 'now', 'deliver']);
  });
});

describe('problems are said plainly, with where they are and what would be valid', () => {
  it('a person who does not exist', () => {
    const problems = problemsWith((r) => (r.steps[0]!.work!.by = 'sam'));
    expect(problems).toEqual([{ at: 'steps.enclosure.work.by', message: `There's no person "sam". Known: shaun-home, shaun-workshop.` }]);
  });

  it('an item that does not exist', () => {
    const problems = problemsWith((r) => (r.steps[1]!.uses = { abs: 560 }));
    expect(problems).toEqual([{ at: 'steps.upper-housing.uses.abs', message: expect.stringMatching(/^"abs" isn't one of the items\. Known: enclosure, petg/) }]);
  });

  it('a time nobody could read', () => {
    const problems = problemsWith((r) => (r.steps[1]!.job!.time = 'about a day'));
    expect(problems).toEqual([{ at: 'steps.upper-housing.job.time', message: `Can't read "about a day" as a length of time. Write it like "13h30m", "7m" or "45s".` }]);
  });

  it('a hold point after the job is over', () => {
    const problems = problemsWith((r) => (r.steps[2]!.job!.holds = ['17h']));
    expect(problems[0]!.at).toBe('steps.lower-housing.job.holds.0');
  });

  it('a step that is neither hands-on nor a machine job, and one that is both', () => {
    expect(problemsWith((r) => delete r.steps[0]!.work)[0]!.message).toMatch(/exactly one of "work".*or "job"/);
    expect(problemsWith((r) => (r.steps[0]!.job = { time: '1h', attend: 'shaun-home' }))[0]!.at).toBe('steps.enclosure');
  });

  it('a machine on a step done by hand', () => {
    const problems = problemsWith((r) => (r.machines[0]!.running = { makes: 'enclosure' }));
    expect(problems.find((p) => p.at === 'machines.h2d-1.running.makes')!.message).toMatch(/made by hand/);
  });

  it('a machine job no machine is running', () => {
    const problems = problemsWith((r) => (r.machines = r.machines.filter((m) => m.running?.makes !== 'upper-housing')));
    expect(problems).toEqual([{ at: 'steps.upper-housing.job', message: expect.stringMatching(/No machine is running "upper-housing"/) }]);
  });

  it('an order for something nothing makes', () => {
    expect(problemsWith((r) => (r.deliver.item = 'widget'))).toContainEqual({ at: 'deliver.item', message: `Nothing makes "widget": add a step that makes it.` });
  });

  it('steps that go round in a circle', () => {
    const problems = problemsWith((r) => (r.steps.find((s) => s.makes === 'mid-plate')!.uses!['mid-plate-welded'] = 1));
    expect(problems).toEqual([
      {
        at: 'steps.mid-plate-welded',
        message:
          'The steps go round in a circle: mid-plate-welded needs mid-plate-fitted, which needs mid-plate-clean, which needs mid-plate, which needs mid-plate-welded.',
      },
    ]);
  });

  it('a window that runs backwards, and a wrong day', () => {
    const problems = problemsWith((r) => {
      r.people[1]!.around[0]!.to = '08:00';
      r.now.day = 'sunday' as never;
    });
    expect(problems.map((p) => p.at)).toEqual(['now.day', 'people.shaun-workshop.around.0']);
  });

  it('negative stock and duplicate ids', () => {
    const problems = problemsWith((r) => {
      r.items[1]!.onHand = -5;
      r.people.push({ ...r.people[0]! });
    });
    expect(problems.map((p) => p.at)).toEqual(['people.shaun-home', 'items.petg.onHand']);
  });
});

describe('assumptions are data', () => {
  it('each points at a real value in the recipe', () => {
    for (const a of dustRanger.assumed!) expect(lookup(dustRanger, a.at), a.at).not.toBeUndefined();
    expect(lookup(dustRanger, 'items.petg.onHand')).toBe(17000);
    expect(lookup(dustRanger, 'steps.mid-plate.uses.sheet')).toBe(0.05);
    expect(lookup(dustRanger, 'people.shaun-workshop.around.0.from')).toBe('09:00');
  });

  it('one that points at nothing is a problem', () => {
    const problems = problemsWith((r) => r.assumed!.push({ at: 'items.abs.onHand', note: 'a guess' }));
    expect(problems).toEqual([{ at: 'assumed.10.at', message: `"items.abs.onHand" doesn't point at a value in this recipe.` }]);
  });

  it('a range runs lowest to highest', () => {
    const problems = problemsWith((r) => r.assumed!.push({ at: 'items.petg.onHand', note: 'x', range: [20000, 14000] }));
    expect(problems[0]!.at).toBe('assumed.10.range');
  });

  it('can be found for anything in the recipe', () => {
    expect(assumptionsAt(dustRanger, 'items.petg').map((a) => a.at)).toEqual(['items.petg.onHand']);
    expect(assumptionsAt(dustRanger, 'people.shaun-workshop')).toHaveLength(1);
  });
});
