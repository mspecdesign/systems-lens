import {
  CATALOGUE,
  QUESTION_KINDS,
  answer,
  areas,
  build,
  compare,
  progress,
  readRecipeText,
  sensitivity,
  type Answer,
  type Change,
  type Problem,
  type Question,
  type Recipe,
} from '@systems-lens/authoring';

/**
 * The command line: the fast loop for tuning a description. Check it, ask it, compare a change,
 * test which assumptions matter, all from a file, in plain words (or JSON for a program or an LLM
 * driving it). Pure: arguments and a way to read files in, text and an exit code out.
 */

export interface Output {
  out: string;
  code: number;
}

export const HELP = `lens: ask a described system questions, from the command line.

  lens check   <recipe.json>                       Is it a recipe that will build? Problems, in plain words.
  lens status  <recipe.json>                       Where it stands now: progress, areas, assumptions.
  lens ask     <recipe.json> [question...]         Answer questions (default: the ones kept in the file).
  lens compare <recipe.json> <question> <change...> The question with and without changes, side by side.
  lens matter  <recipe.json> <question>            Which assumptions with a range move the answer.
  lens questions                                   The kinds of question, and how to write them.

Questions:  finish | finish:4 | ready-by:2026-12-12 08:00 | ready-by:sat 08:00#4
            runs-out:<item> | holding-up | limits | cover | order-by | critical
            or JSON: '{"ask":"ready-by","by":"2026-12-12","count":4}'
Changes:    --set <place>=<value>              e.g. --set items.petg.onHand=20000
            --receive <item>:<amount>@<when>   e.g. --receive controller:5@2026-12-18
Options:    --json   print JSON instead of words.
`;

export function lens(argv: string[], read: (path: string) => string): Output {
  const json = argv.includes('--json');
  const args = argv.filter((a) => a !== '--json');
  const [command, file, ...rest] = args;
  if (!command || command === 'help' || command === '--help' || command === '-h') return { out: HELP, code: 0 };
  if (command === 'questions') return { out: questionsHelp(json), code: 0 };
  if (!file) return { out: `"${command}" needs a recipe file.\n\n${HELP}`, code: 2 };

  let text: string;
  try {
    text = read(file);
  } catch {
    return { out: `Can't read ${file}.`, code: 2 };
  }
  const read_ = readRecipeText(text);
  if (!read_.recipe) return problems(file, read_.problems, json);
  const recipe = read_.recipe;

  switch (command) {
    case 'check':
      return json ? { out: JSON.stringify({ ok: true, name: recipe.name }), code: 0 } : { out: `${file}: OK. "${recipe.name}" will build.`, code: 0 };
    case 'status':
      return status(recipe, json);
    case 'ask': {
      const parsed = rest.length ? rest.map((r) => parseQuestion(r, recipe)) : (recipe.ask ?? [{ ask: 'finish' }, { ask: 'limits' }]).map((q) => ({ q }));
      const bad = parsed.filter((p) => 'problem' in p);
      if (bad.length) return { out: bad.map((p) => (p as { problem: string }).problem).join('\n'), code: 2 };
      const world = build(recipe);
      const answers = parsed.map((p) => answer(recipe, world, (p as { q: Question }).q));
      return { out: json ? JSON.stringify(answers, null, 2) : answers.map(words).join('\n\n'), code: 0 };
    }
    case 'compare': {
      const [qText, ...changeArgs] = rest;
      if (!qText) return { out: 'compare needs a question, then changes (--set or --receive).', code: 2 };
      const q = parseQuestion(qText, recipe);
      if ('problem' in q) return { out: q.problem, code: 2 };
      const changes = parseChanges(changeArgs);
      if ('problem' in changes) return { out: changes.problem, code: 2 };
      if (changes.list.length === 0) return { out: 'compare needs at least one change: --set <place>=<value> or --receive <item>:<amount>@<when>.', code: 2 };
      const c = compare(recipe, q.q, { changes: changes.list });
      if ('problems' in c) return problems(file, c.problems, json);
      if (json) return { out: JSON.stringify(c, null, 2), code: 0 };
      return {
        out: [c.question, '', `With: ${c.changes.join('; ')}`, `=> ${c.difference}`, '', 'As it is:', indent(words(c.base)), '', 'With the change:', indent(words(c.changed))].join('\n'),
        code: 0,
      };
    }
    case 'matter': {
      const [qText] = rest;
      if (!qText) return { out: 'matter needs a question.', code: 2 };
      const q = parseQuestion(qText, recipe);
      if ('problem' in q) return { out: q.problem, code: 2 };
      const s = sensitivity(recipe, q.q);
      if (json) return { out: JSON.stringify(s, null, 2), code: 0 };
      const lines = s.tried.map((t, i) => `${i + 1}. ${t.label}. ${t.text}`);
      if (!lines.length) lines.push('No assumption has a range, so none can be tried. Give one a "range" in the recipe.');
      if (s.untried.length) lines.push('', `Not tried (no range given): ${s.untried.join('; ')}.`);
      return { out: lines.join('\n'), code: 0 };
    }
    default:
      return { out: `"${command}" isn't a command.\n\n${HELP}`, code: 2 };
  }
}

function problems(file: string, list: Problem[], json: boolean): Output {
  if (json) return { out: JSON.stringify({ ok: false, problems: list }, null, 2), code: 1 };
  const lines = list.map((p) => (p.at ? `  ${p.at}: ${p.message}` : `  ${p.message}`));
  return { out: `${file}: ${list.length === 1 ? 'one thing' : `${list.length} things`} to fix.\n${lines.join('\n')}`, code: 1 };
}

function status(recipe: Recipe, json: boolean): Output {
  const world = build(recipe);
  const s = { name: recipe.name, progress: progress(recipe, world), areas: areas(world), assumed: (recipe.assumed ?? []).map((a) => `${a.at}: ${a.note}`) };
  if (json) return { out: JSON.stringify(s, null, 2), code: 0 };
  const parts = [recipe.name, '', ...s.progress, '', 'By area:', ...s.areas.map((a) => `  ${a}`)];
  if (s.assumed.length) parts.push('', 'Assumed:', ...s.assumed.map((a) => `  ${a}`));
  return { out: parts.join('\n'), code: 0 };
}

/** An answer in words: the answer, its reasons, what it rests on, and how far it looked. */
export function words(a: Answer): string {
  const lines = [a.question, `  ${a.answer}`];
  if (a.reasons.length) lines.push(...a.reasons.map((r) => `    ${r}`));
  if (a.assumptions.length) lines.push(`  Rests on ${a.assumptions.length} assumption${a.assumptions.length === 1 ? '' : 's'}:`, ...a.assumptions.map((x) => `    - ${x}`));
  lines.push(`  Asked ${a.asOf}. ${a.reach}`);
  return lines.join('\n');
}

const indent = (s: string) =>
  s
    .split('\n')
    .map((l) => `  ${l}`)
    .join('\n');

/**
 * A question as written on the command line: a kind, then what it needs after a colon ("finish:4",
 * "runs-out:petg", "ready-by:sat 08:00#4" with a count after a #). Or JSON. Checked against the recipe the same way as the file.
 */
export function parseQuestion(text: string, recipe: Recipe): { q: Question } | { problem: string } {
  let q: unknown;
  if (text.trim().startsWith('{')) {
    try {
      q = JSON.parse(text);
    } catch {
      return { problem: `Can't read the question ${text} as JSON.` };
    }
  } else {
    const [kind, ...more] = text.split(':');
    const arg = more.join(':');
    if (kind === 'finish') q = arg ? { ask: 'finish', count: Number(arg) } : { ask: 'finish' };
    else if (kind === 'ready-by') {
      // "ready-by:2026-12-12 08:00#4": a count, if any, after a #.
      const [by, count] = arg.split('#');
      q = { ask: 'ready-by', by: (by ?? '').trim(), ...(count !== undefined ? { count: Number(count) } : {}) };
    } else if (kind === 'runs-out') q = { ask: 'runs-out', item: arg };
    else q = { ask: kind };
  }
  // The recipe checker says what's wrong with a question, in the same words as the file would get.
  const checked = readRecipeText(JSON.stringify({ ...recipe, ask: [q] }));
  if (!checked.recipe) return { problem: checked.problems.map((p) => p.message).join(' ') };
  return { q: q as Question };
}

/** --set place=value and --receive item:amount@when, in any order. */
export function parseChanges(args: string[]): { list: Change[] } | { problem: string } {
  const list: Change[] = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    const value = args[i + 1];
    if ((flag !== '--set' && flag !== '--receive') || value === undefined) return { problem: `Expected --set <place>=<value> or --receive <item>:<amount>@<when>, got "${flag}".` };
    i++;
    if (flag === '--set') {
      const eq = value.indexOf('=');
      if (eq < 1) return { problem: `--set needs <place>=<value>, got "${value}".` };
      const raw = value.slice(eq + 1);
      list.push({ set: value.slice(0, eq), to: raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw });
    } else {
      const m = /^([^:]+):([\d.]+)@(.+)$/.exec(value);
      if (!m) return { problem: `--receive needs <item>:<amount>@<when>, got "${value}".` };
      list.push({ receive: m[1]!, amount: Number(m[2]), on: m[3]! });
    }
  }
  return { list };
}

function questionsHelp(json: boolean): string {
  if (json) return JSON.stringify({ kinds: QUESTION_KINDS, catalogue: CATALOGUE }, null, 2);
  return CATALOGUE.map((c) => `  ${c.ask.padEnd(11)} ${c.title}${c.needs === 'time' ? '  (ready-by:<when>[#count])' : c.needs === 'item' ? '  (runs-out:<item>)' : ''}`).join('\n');
}
