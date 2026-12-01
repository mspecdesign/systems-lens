import { applyChanges, describeChange, lookup, phrase, place, type Change, type Comparison, type Problem, type Question, type Recipe } from '@systems-lens/authoring';
import { useMemo, useState, type ReactNode } from 'react';
import { run } from './ask';
import { AnswerCard } from './Questions';

/**
 * What if…? Pick a question, make some changes, and see the two runs side by side from the
 * recipe's own start. Never a prediction: what the model does under each.
 */
export function WhatIf({ recipe, kept, whys }: { recipe: Recipe; kept: Question[]; whys: (lines: string[]) => ReactNode }) {
  const questions = kept.filter((q) => q.ask !== 'holding-up');
  const [qi, setQi] = useState(0);
  const [changes, setChanges] = useState<Change[]>([]);
  const [result, setResult] = useState<Comparison | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [working, setWorking] = useState(false);
  const q = questions[Math.min(qi, questions.length - 1)];

  if (!q) return <p className="muted small">Keep a question above first: a what-if compares its answer with and without your changes.</p>;

  const add = (c: Change) => {
    const check = applyChanges(recipe, [...changes, c]);
    if (check.problems.length) return setProblems(check.problems);
    setProblems([]);
    setChanges([...changes, c]);
    setResult(null);
  };

  const compareNow = () => {
    setWorking(true);
    run({ kind: 'compare', recipe, question: q, changes })
      .then((r) => ('problems' in r ? setProblems(r.problems) : setResult(r)))
      .finally(() => setWorking(false));
  };

  return (
    <div className="whatif">
      <select value={qi} onChange={(e) => (setQi(Number(e.target.value)), setResult(null))} aria-label="Question to compare">
        {questions.map((x, i) => (
          <option key={i} value={i}>
            {phrase(recipe, x)}
          </option>
        ))}
      </select>

      {changes.length > 0 && (
        <ul className="changes">
          {changes.map((c, i) => (
            <li key={i}>
              <span>{describeChange(recipe, c)}</span>
              <button className="quiet" aria-label="Remove this change" onClick={() => (setChanges(changes.filter((_, k) => k !== i)), setResult(null))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <AddChange recipe={recipe} onAdd={add} />
      {problems.map((p, i) => (
        <p key={i} className="problem">
          {p.message}
        </p>
      ))}

      <button className="primary" disabled={working || changes.length === 0} onClick={compareNow}>
        {working ? 'Running both…' : 'Compare'}
      </button>

      {result && (
        <div className="comparison">
          <p className="difference">{result.difference}</p>
          <div className="sides">
            <div>
              <h4>As it is</h4>
              <AnswerCard recipe={recipe} q={q} a={result.base} stale={false} whys={whys} />
            </div>
            <div>
              <h4>With the change</h4>
              <AnswerCard recipe={recipe} q={q} a={result.changed} stale={false} whys={whys} />
            </div>
          </div>
          <p className="muted small">Both from the recipe's start ({result.base.asOf}), the only difference being the change.</p>
        </div>
      )}
    </div>
  );
}

/** The values worth changing: assumptions first, then what's on hand and how long each step takes. */
function places(recipe: Recipe): { at: string; label: string }[] {
  const ats = [
    ...(recipe.assumed ?? []).map((a) => a.at),
    ...recipe.items.filter((i) => i.id !== recipe.deliver.item).map((i) => `items.${i.id}.onHand`),
    ...recipe.steps.map((s) => `steps.${s.makes}.${s.work ? 'work' : 'job'}.time`),
    'deliver.quantity',
  ];
  const seen = new Set<string>();
  return ats
    .filter((at) => {
      const v = lookup(recipe, at);
      if (seen.has(at) || (typeof v !== 'number' && typeof v !== 'string' && !at.endsWith('.onHand'))) return false;
      seen.add(at);
      return true;
    })
    .map((at) => ({ at, label: `${place(recipe, at)}${(recipe.assumed ?? []).some((a) => a.at === at) ? ' (assumed)' : ''}` }));
}

function AddChange({ recipe, onAdd }: { recipe: Recipe; onAdd: (c: Change) => void }) {
  const options = useMemo(() => places(recipe), [recipe]);
  const stocked = recipe.items.filter((i) => i.id !== recipe.deliver.item);
  const [mode, setMode] = useState<'set' | 'receive'>('set');
  const [at, setAt] = useState(options[0]?.at ?? '');
  const [to, setTo] = useState('');
  const [item, setItem] = useState(stocked[0]?.id ?? '');
  const [qty, setQty] = useState('');
  const [on, setOn] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const current = lookup(recipe, at);
  const numeric = typeof current === 'number' || at.endsWith('.onHand') || at.startsWith('deliver.');
  const unit = (id: string) => recipe.items.find((i) => i.id === id)?.unit;
  const atUnit = at.startsWith('items.') ? unit(at.split('.')[1]!) : at.includes('.uses.') ? unit(at.split('.')[3]!) : undefined;

  const submit = () => {
    setProblem(null);
    if (mode === 'set') {
      if (to.trim() === '') return setProblem('Give the new value.');
      if (numeric && !Number.isFinite(Number(to))) return setProblem(`${to} isn't a number.`);
      onAdd({ set: at, to: numeric ? Number(to) : to.trim() });
      setTo('');
    } else {
      if (!(Number(qty) > 0)) return setProblem('How much arrives?');
      if (on.trim() === '') return setProblem('When does it arrive?');
      onAdd({ receive: item, amount: Number(qty), on: on.trim() });
      setQty('');
    }
  };

  return (
    <form
      className="add-change"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="row">
        <button type="button" className={mode === 'set' ? 'on' : ''} onClick={() => setMode('set')}>
          Change a value
        </button>
        <button type="button" className={mode === 'receive' ? 'on' : ''} onClick={() => setMode('receive')}>
          A delivery
        </button>
      </div>
      {mode === 'set' ? (
        <>
          <select value={at} onChange={(e) => setAt(e.target.value)} aria-label="Which value">
            {options.map((o) => (
              <option key={o.at} value={o.at}>
                {o.label}
              </option>
            ))}
          </select>
          <input
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder={`now ${current === undefined ? 'nothing' : String(current)}${atUnit ? ` ${atUnit}` : ''}`}
            aria-label="New value"
          />
        </>
      ) : (
        <>
          <select value={item} onChange={(e) => setItem(e.target.value)} aria-label="What arrives">
            {stocked.map((i) => (
              <option key={i.id} value={i.id}>
                {i.label ?? i.id}
              </option>
            ))}
          </select>
          <input value={qty} onChange={(e) => setQty(e.target.value)} placeholder={`how much${unit(item) ? ` (${unit(item)})` : ''}`} aria-label="How much" />
          <input value={on} onChange={(e) => setOn(e.target.value)} placeholder={recipe.now.date ? 'when: 2026-11-09 10:00 or mon 10:00' : 'when: mon 10:00'} aria-label="When" />
        </>
      )}
      <button type="submit">Add change</button>
      {problem && <p className="problem">{problem}</p>}
    </form>
  );
}
