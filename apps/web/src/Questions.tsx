import { CATALOGUE, boughtItems, phrase, worldTime, type Answer, type Question, type Recipe, type Sensitivity } from '@systems-lens/authoring';
import type { World } from '@systems-lens/engine';
import { useState, type ReactNode } from 'react';
import { run } from './ask';

interface Props {
  recipe: Recipe;
  world: World;
  /** The questions kept with this recipe. */
  kept: Question[];
  onKeep: (q: Question) => void;
  onForget: (index: number) => void;
  /** Draws the 5 Whys (shared with the node panel). */
  whys: (lines: string[]) => ReactNode;
}

const key = (q: Question) => JSON.stringify(q);

/**
 * Questions as controls: the ones kept with the recipe, each asked on request against the world
 * as it stands, and a way to ask something new (and keep it, so Save writes it into the file).
 */
export function Questions({ recipe, world, kept, onKeep, onForget, whys }: Props) {
  const [answers, setAnswers] = useState<Record<string, { at: number; a: Answer }>>({});
  const [working, setWorking] = useState<string | null>(null);
  /** A question asked once without keeping it: shown under the form. */
  const [once, setOnce] = useState<Question | null>(null);

  const ask = (q: Question) => {
    const k = key(q);
    const at = world.time;
    setWorking(k);
    // Worked out in the worker: the map keeps running meanwhile.
    run({ kind: 'answer', recipe, world, question: q })
      .then((a) => setAnswers((all) => ({ ...all, [k]: { at, a } })))
      .finally(() => setWorking(null));
  };

  return (
    <>
      <ul className="questions">
        {kept.map((q, i) => {
          const k = key(q);
          const got = answers[k];
          return (
            <li key={k}>
              <div className="question">
                <span>{phrase(recipe, q, world.time)}</span>
                <button onClick={() => ask(q)} disabled={working !== null}>
                  {working === k ? 'Working it out…' : got ? 'Ask again' : 'Ask'}
                </button>
                <button className="quiet" onClick={() => onForget(i)} title="Stop keeping this question" aria-label="Forget this question">
                  ×
                </button>
              </div>
              {got && <AnswerCard recipe={recipe} q={q} a={got.a} stale={got.at !== world.time} whys={whys} />}
            </li>
          );
        })}
      </ul>
      <AskNew
        recipe={recipe}
        world={world}
        kept={kept}
        onKeep={onKeep}
        onAsk={(q, keep) => {
          setOnce(keep ? null : q);
          ask(q);
        }}
      />
      {once && answers[key(once)] && (
        <div className="once">
          <p className="question-text">{phrase(recipe, once, answers[key(once)]!.at)}</p>
          <AnswerCard recipe={recipe} q={once} a={answers[key(once)]!.a} stale={answers[key(once)]!.at !== world.time} whys={whys} />
        </div>
      )}
    </>
  );
}

export function AnswerCard({
  recipe,
  q,
  a,
  stale,
  whys,
}: {
  recipe: Recipe;
  q: Question;
  a: Answer;
  stale: boolean;
  whys: (lines: string[]) => ReactNode;
}) {
  const fiveWhys = a.reasons.length > 0 && a.reasons[0]!.startsWith('Problem:');
  return (
    <div className="answer">
      <p className="finding">{a.answer}</p>
      {a.reasons.length > 0 &&
        (fiveWhys ? (
          whys(a.reasons)
        ) : (
          <ul className="plain">
            {a.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        ))}
      {a.assumptions.length > 0 && (
        <details>
          <summary>
            Rests on {a.assumptions.length} assumption{a.assumptions.length === 1 ? '' : 's'}
          </summary>
          <ul className="plain">
            {a.assumptions.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
          {(q.ask === 'finish' || q.ask === 'ready-by' || q.ask === 'runs-out') && <WhichMatter recipe={recipe} q={q} />}
        </details>
      )}
      <p className="muted small">
        Asked {a.asOf}
        {stale ? ' (time has moved on: ask again)' : ''}. {a.reach}
      </p>
    </div>
  );
}

/** Try each assumption with a range at both ends: which ones move this answer, biggest first. */
function WhichMatter({ recipe, q }: { recipe: Recipe; q: Question }) {
  const [result, setResult] = useState<{ tried: Sensitivity[]; untried: string[] } | null>(null);
  const [working, setWorking] = useState(false);
  const ranged = (recipe.assumed ?? []).filter((x) => x.range).length;
  if (ranged === 0) return <p className="muted small">None of these has a range, so none can be tested. Give one a range in the recipe to see if it matters.</p>;
  return (
    <div className="matter">
      <button
        disabled={working}
        onClick={() => {
          setWorking(true);
          run({ kind: 'sensitivity', recipe, question: q })
            .then(setResult)
            .finally(() => setWorking(false));
        }}
      >
        {working ? `Trying ${ranged * 2} runs…` : result ? 'Test again' : 'Which ones matter?'}
      </button>
      {result && (
        <>
          <ol className="plain">
            {result.tried.map((t) => (
              <li key={t.at}>
                <strong>{t.label}.</strong> {t.text}
              </li>
            ))}
          </ol>
          <p className="muted small">
            From the recipe's start, each tried at both ends of its range with the rest as written.
            {result.untried.length > 0 && ` Not tested (no range given): ${result.untried.join('; ')}.`}
          </p>
        </>
      )}
    </div>
  );
}

/** Ask something new: pick a kind of question, fill in what it needs. */
function AskNew({
  recipe,
  world,
  onAsk,
  onKeep,
  kept,
}: {
  recipe: Recipe;
  world: World;
  onAsk: (q: Question, keep: boolean) => void;
  onKeep: (q: Question) => void;
  kept: Question[];
}) {
  const items = boughtItems(recipe);
  const [kind, setKind] = useState<Question['ask']>('ready-by');
  const [time, setTime] = useState('');
  const [item, setItem] = useState(items[0]?.id ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const [count, setCount] = useState('');
  const needs = CATALOGUE.find((c) => c.ask === kind)?.needs;
  const counts = kind === 'finish' || kind === 'ready-by';

  const build = (): Question | undefined => {
    // "How many": blank means the whole order.
    let n: number | undefined;
    if (counts && count.trim() !== '') {
      n = Number(count);
      if (!Number.isInteger(n) || n < 1 || n > recipe.deliver.quantity) {
        setProblem(`How many: a whole number from 1 to ${recipe.deliver.quantity}, or blank for all.`);
        return undefined;
      }
    }
    const some = n !== undefined && n < recipe.deliver.quantity ? { count: n } : {};
    if (kind === 'finish') return { ask: 'finish', ...some };
    if (kind === 'ready-by') {
      try {
        if (worldTime(recipe, time, world.time) < world.time) throw new Error(`${time} has already passed.`);
      } catch (e) {
        setProblem(e instanceof Error ? e.message : String(e));
        return undefined;
      }
      return { ask: 'ready-by', by: time.trim(), ...some };
    }
    if (kind === 'runs-out') return { ask: 'runs-out', item };
    return { ask: kind } as Question;
  };

  const go = (keep: boolean) => {
    setProblem(null);
    const q = build();
    if (!q) return;
    if (keep && !kept.some((k) => key(k) === key(q))) onKeep(q);
    onAsk(q, keep);
  };

  return (
    <form
      className="ask-new"
      onSubmit={(e) => {
        e.preventDefault();
        go(true);
      }}
    >
      <h4>Ask something new</h4>
      <select value={kind} onChange={(e) => setKind(e.target.value as Question['ask'])} aria-label="Kind of question">
        {CATALOGUE.filter((c) => c.ask !== 'runs-out' || items.length > 0).map((c) => (
          <option key={c.ask} value={c.ask}>
            {c.title}
          </option>
        ))}
      </select>
      {needs === 'time' && (
        <input
          value={time}
          onChange={(e) => setTime(e.target.value)}
          placeholder={recipe.now.date ? '2026-12-12 08:00 or sat 08:00' : 'sat 08:00'}
          aria-label="Ready by when"
        />
      )}
      {counts && (
        <input value={count} onChange={(e) => setCount(e.target.value)} placeholder={`how many (blank: all ${recipe.deliver.quantity})`} aria-label="How many" />
      )}
      {needs === 'item' && (
        <select value={item} onChange={(e) => setItem(e.target.value)} aria-label="Which item">
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </select>
      )}
      <div className="row">
        <button type="submit" title="Ask, and keep the question with the recipe (Save writes it into the file)">
          Ask and keep
        </button>
        <button type="button" className="quiet" onClick={() => go(false)}>
          Just ask
        </button>
      </div>
      {problem && <p className="problem">{problem}</p>}
    </form>
  );
}
