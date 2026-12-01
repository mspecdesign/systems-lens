import { getNode, resolve, type Input, type World } from '@systems-lens/engine';
import { useState, type ReactNode } from 'react';
import { jobState, type Scenario } from './scenarios';
import { STATUS_LABEL } from './style';

interface Props {
  world: World;
  scenario: Scenario;
  selected: string | null;
  onInput: (...inputs: Input[]) => void;
}

export function Panel({ world, scenario, selected, onInput }: Props) {
  if (!selected || !world.nodes.some((n) => n.id === selected)) return <Overview world={world} scenario={scenario} />;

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

function Overview({ world, scenario }: { world: World; scenario: Scenario }) {
  const [finish, setFinish] = useState<{ at: number; text: string; why?: string[] } | null>(null);
  const [working, setWorking] = useState(false);
  const ask = () => {
    setWorking(true);
    // Let the button repaint before the simulation runs.
    setTimeout(() => {
      setFinish({ at: world.time, ...scenario.forecastFinish!(world) });
      setWorking(false);
    }, 20);
  };

  return (
    <aside className="panel">
      <h2>Overview</h2>
      {scenario.overview(world).map((s) => (
        <Section key={s.title} title={s.title}>
          <ul className="plain">
            {s.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </Section>
      ))}
      {scenario.forecastFinish && (
        <Section title="When will it be done?">
          <button onClick={ask} disabled={working}>
            {working ? 'Running it forward…' : 'Run it forward'}
          </button>
          {finish && (
            <>
              <p className="finding">
                {finish.text}
                {finish.at !== world.time && <span className="muted"> (as of {scenario.clock({ ...world, time: finish.at })})</span>}
              </p>
              {finish.why && finish.why.length > 0 && <Lines lines={finish.why} />}
              <p className="muted small">If nothing changes and the assumptions hold.</p>
            </>
          )}
        </Section>
      )}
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
