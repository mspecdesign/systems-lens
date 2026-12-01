import { getNode, resolve, type Input, type World } from '@systems-lens/engine';
import type { Question } from '@systems-lens/authoring';
import type { ReactNode } from 'react';
import { Questions } from './Questions';
import { WhatIf } from './WhatIf';
import { jobState, type Scenario } from './scenarios';
import { STATUS_LABEL } from './style';

/** The questions kept with the recipe, and how to keep or forget one. */
export interface QuestionProps {
  kept: Question[];
  onKeep: (q: Question) => void;
  onForget: (index: number) => void;
}

interface Props {
  world: World;
  scenario: Scenario;
  selected: string | null;
  onInput: (...inputs: Input[]) => void;
  questions?: QuestionProps;
}

export function Panel({ world, scenario, selected, onInput, questions }: Props) {
  if (!selected || !world.nodes.some((n) => n.id === selected)) return <Overview world={world} scenario={scenario} questions={questions} />;

  const node = getNode(world, selected);
  const label = typeof node.attrs.label === 'string' ? node.attrs.label : node.id;
  const quantities = resolve(world, scenario.model).quantities ?? {};
  const whys = scenario.whys(world, node.id);
  const job = jobState(world, node);
  const stocks = Object.entries(node.stocks).filter(([q, v]) => Math.abs(v) > 1e-6 && !q.startsWith('wo:') && !q.startsWith('time:'));
  const actions = scenario.nodeActions?.(world, node) ?? [];

  return (
    <aside className="panel">
      <h2>{capital(label)}</h2>
      <span className={`chip chip-${node.status}`}>{STATUS_LABEL[node.status]}</span>
      {job && <p className="job">{capital(job)}.</p>}

      {whys.length > 0 && (
        <Section title="Why">
          <Lines lines={whys} />
        </Section>
      )}

      {stocks.length > 0 && (
        <Section title="Holding">
          <table className="stocks">
            <tbody>
              {stocks.map(([q, v]) => (
                <tr key={q}>
                  <td>{quantities[q]?.label ?? q}</td>
                  <td className="num">{formatStock(v, quantities[q]?.unit, node.limits[q])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {actions.length > 0 && (
        <Section title="Actions">
          <div className="actions">
            {actions.map((a) => (
              <button key={a.label} disabled={a.disabled} onClick={() => onInput(...a.inputs)}>
                {a.label}
              </button>
            ))}
          </div>
        </Section>
      )}
    </aside>
  );
}

function Overview({ world, scenario, questions }: { world: World; scenario: Scenario; questions?: QuestionProps }) {
  return (
    <aside className="panel">
      <h2>Overview</h2>
      {scenario.recipe && questions && (
        <Section title="Questions">
          <Questions recipe={scenario.recipe} world={world} {...questions} whys={(lines) => <Lines lines={lines} />} />
        </Section>
      )}
      {scenario.recipe && questions && (
        <Section title="What if…?">
          <WhatIf recipe={scenario.recipe} kept={questions.kept} whys={(lines) => <Lines lines={lines} />} />
        </Section>
      )}
      {scenario.overview(world).map((s) => (
        <Section key={s.title} title={s.title}>
          <ul className="plain">
            {s.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </Section>
      ))}
      <p className="hint">Click a node to see its state and why. Drag to move it.</p>
    </aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <ol className="lines">
      {lines.map((l, i) => (
        <li key={i} className={l.includes('<-') ? 'root' : undefined}>
          {l.replace(/\s+<- (root|contributing) cause$/, '')}
          {l.includes('<- root cause') && <span className="tag">root cause</span>}
          {l.includes('<- contributing cause') && <span className="tag">contributing cause</span>}
        </li>
      ))}
    </ol>
  );
}

function formatStock(v: number, unit: string | undefined, limit: number | undefined): string {
  if (unit === '$') return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  if (unit === 'g') return `${(v / 1000).toFixed(1)} kg`;
  if (unit === undefined && Math.abs(v) <= 1 && limit === undefined) return `${Math.round(v * 100)}%`;
  const value = Math.round(v * 10) / 10;
  return `${value.toLocaleString()}${unit ? ` ${unit}` : ''}${limit !== undefined ? ` / ${limit}` : ''}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
