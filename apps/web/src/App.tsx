import { forecast, trace, type Input, type World } from '@systems-lens/engine';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { layout, loadPositions, savePositions, type Point, type Positions } from './layout';
import { MapView, type Highlight } from './MapView';
import { Panel } from './Panel';
import { nextStop, scenarios, type Scenario } from './scenarios';
import { useSimulation } from './useSimulation';

const CHOICE_KEY = 'systems-lens.scenario';

export function App() {
  const [id, setId] = useState(() => {
    try {
      return localStorage.getItem(CHOICE_KEY) ?? scenarios[0]!.id;
    } catch {
      return scenarios[0]!.id;
    }
  });
  const scenario = scenarios.find((s) => s.id === id) ?? scenarios[0]!;
  const choose = (next: string) => {
    setId(next);
    try {
      localStorage.setItem(CHOICE_KEY, next);
    } catch {
      // Not remembered; fine.
    }
  };
  // A fresh workspace per scenario: its own world, clock and layout.
  return <Workspace key={scenario.id} scenario={scenario} onChoose={choose} />;
}

function Workspace({ scenario, onChoose }: { scenario: Scenario; onChoose: (id: string) => void }) {
  const { world, speed, setSpeed, apply, reset } = useSimulation(scenario.start, scenario.model, scenario.dt, scenario.speeds[1]?.value ?? 1);
  const [layerId, setLayerId] = useState(scenario.layers[0]!.id);
  const [drivers, setDrivers] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // The map shows the system, not its bookkeeping (work orders live in the panel).
  const view = useMemo((): World => {
    const hideNode = scenario.hidden?.node;
    const hideLink = scenario.hidden?.link;
    if (!hideNode && !hideLink) return world;
    const nodes = world.nodes.filter((n) => !hideNode?.(n));
    const shown = new Set(nodes.map((n) => n.id));
    const links = world.links.filter((l) => shown.has(l.from) && (shown.has(l.to) || l.kind === 'influence') && !hideLink?.(l));
    return { ...world, nodes, links };
  }, [world, scenario]);

  const [positions, setPositions] = useState<Positions>(() => layout(view, loadPositions(scenario.id)));
  const nodeIds = view.nodes.map((n) => n.id).join('|');
  useEffect(() => {
    // Only when the set of nodes changes, not every tick.
    setPositions((current) => {
      const next = layout(view, current);
      savePositions(scenario.id, next);
      return next;
    });
  }, [nodeIds]);

  const move = useCallback(
    (nodeId: string, to: Point) =>
      setPositions((current) => {
        const next = { ...current, [nodeId]: to };
        savePositions(scenario.id, next);
        return next;
      }),
    [scenario.id],
  );

  const layer = scenario.layers.find((l) => l.id === layerId) ?? scenario.layers[0]!;
  const cells = useMemo(() => layer.layer(world), [layer, world]);

  // Rings: the soonest issue the forecast sees, or for a machine, its next stop (a hold point or the end).
  const foresight = useMemo(() => {
    const soonest = new Map<string, number>();
    const note = (id: string, eta: number) => soonest.set(id, Math.min(soonest.get(id) ?? Infinity, eta));
    for (const f of forecast(world, scenario.model)) {
      if (f.eta === undefined) continue;
      note(f.kind === 'stock' ? f.nodeId : (world.links.find((l) => l.id === f.linkId)?.from ?? f.target), f.eta);
    }
    for (const n of world.nodes) {
      const stop = nextStop(n);
      if (stop !== undefined) note(n.id, stop);
    }
    return soonest;
  }, [world, scenario.model]);

  const highlight = useMemo((): Highlight | null => {
    if (!selected || !world.nodes.some((n) => n.id === selected)) return null;
    const trail = trace(world, scenario.model, selected);
    if (trail.length === 0) return null;
    return {
      nodes: new Set(trail.filter((c) => c.kind === 'node').map((c) => c.id)),
      links: new Set(trail.filter((c) => c.kind === 'link').map((c) => c.id)),
    };
  }, [selected, world, scenario.model]);

  const input = (...inputs: Input[]) => setMessage(apply(...inputs) ?? null);

  return (
    <div className="app">
      <header className="bar">
        <select className="scenario" value={scenario.id} onChange={(e) => onChoose(e.target.value)} aria-label="System">
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <div className="clock">{scenario.clock(world)}</div>

        <div className="group" role="group" aria-label="Speed">
          {scenario.speeds.map((s) => (
            <button key={s.label} className={speed === s.value ? 'on' : ''} onClick={() => setSpeed(s.value)}>
              {s.label}
            </button>
          ))}
        </div>

        <div className="group" role="group" aria-label="Layer">
          {scenario.layers.map((l) => (
            <button key={l.id} className={layer.id === l.id ? 'on' : ''} onClick={() => setLayerId(l.id)}>
              {l.label}
            </button>
          ))}
          <button className={drivers ? 'on' : ''} onClick={() => setDrivers(!drivers)} title="Show influences: the 'because' links">
            Drivers
          </button>
        </div>

        <div className="group" role="group" aria-label="Actions">
          {scenario.actions(world).map((a) => (
            <button key={a.label} disabled={a.disabled} title={a.title} onClick={() => input(...a.inputs)}>
              {a.label}
            </button>
          ))}
          <button
            onClick={() => {
              reset();
              setSelected(null);
              setMessage(null);
            }}
          >
            Reset
          </button>
        </div>
      </header>

      {message && (
        <div className="toast" role="alert" onClick={() => setMessage(null)}>
          {message}
        </div>
      )}

      <main>
        <MapView
          world={view}
          cells={cells}
          positions={positions}
          foresight={foresight}
          selected={selected}
          highlight={highlight}
          showInfluences={drivers}
          onSelect={setSelected}
          onMove={move}
        />
        <Panel world={world} scenario={scenario} selected={selected} onInput={input} />
      </main>
    </div>
  );
}
