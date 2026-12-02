import { forecast, trace, type Input, type World } from '@systems-lens/engine';
import { fromRecipe, builtIn, nextStop, slug, type Scenario } from './scenarios';
import { loadOpened, loadQuestions, openFile, saveFile, storeOpened, storeQuestions } from './files';
import type { Problem, Question, Recipe } from '@systems-lens/authoring';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { layout, loadPositions, savePositions, type Point, type Positions } from './layout';
import { MapView, type Highlight } from './MapView';
import { Panel, type QuestionProps } from './Panel';
import { useSimulation } from './useSimulation';

const CHOICE_KEY = 'systems-lens.scenario';
const DEFAULT_QUESTIONS: Question[] = [{ ask: 'finish' }, { ask: 'holding-up' }, { ask: 'limits' }];

export function App() {
  const [opened, setOpened] = useState<Recipe[]>(loadOpened);
  const scenarios = useMemo(() => [...builtIn, ...opened.map((r) => fromRecipe(r))], [opened]);
  const [id, setId] = useState(() => {
    try {
      return localStorage.getItem(CHOICE_KEY) ?? builtIn[0]!.id;
    } catch {
      return builtIn[0]!.id;
    }
  });
  const [problems, setProblems] = useState<{ file: string; list: Problem[] } | null>(null);
  const [asks, setAsks] = useState<Record<string, Question[]>>(loadQuestions);
  const [dragging, setDragging] = useState(false);

  const scenario = scenarios.find((s) => s.id === id) ?? scenarios[0]!;
  const choose = (next: string) => {
    setId(next);
    try {
      localStorage.setItem(CHOICE_KEY, next);
    } catch {
      // Not remembered; fine.
    }
  };

  /** Open a recipe file: if it checks, it joins the list (replacing one of the same name) and is shown. */
  const open = async (file: File) => {
    const result = await openFile(file);
    if (!result.recipe) return setProblems({ file: result.file, list: result.problems });
    setProblems(null);
    const next = [...opened.filter((r) => slug(r.name) !== slug(result.recipe.name)), result.recipe];
    setOpened(next);
    storeOpened(next);
    const id = fromRecipe(result.recipe).id;
    // The file's own questions win over any kept here for an earlier copy.
    const { [id]: _earlier, ...rest } = asks;
    setAsks(rest);
    storeQuestions(rest);
    choose(id);
  };

  const close = () => {
    const next = opened.filter((r) => fromRecipe(r).id !== scenario.id);
    setOpened(next);
    storeOpened(next);
    choose(builtIn[0]!.id);
  };

  const isOpened = !builtIn.some((s) => s.id === scenario.id);

  // The questions kept with this recipe: as changed here, else as written in the file, else the two everyone asks.
  const kept = asks[scenario.id] ?? scenario.recipe?.ask ?? DEFAULT_QUESTIONS;
  const setKept = (next: Question[]) => {
    const all = { ...asks, [scenario.id]: next };
    setAsks(all);
    storeQuestions(all);
  };
  const questions: QuestionProps = {
    kept,
    onKeep: (q) => setKept([...kept, q]),
    onForget: (i) => setKept(kept.filter((_, k) => k !== i)),
  };

  return (
    <div
      className={dragging ? 'drop-target' : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) void open(file);
      }}
    >
      {/* A fresh workspace per scenario: its own world, clock and layout. */}
      <Workspace
        key={scenario.id}
        scenario={scenario}
        scenarios={scenarios}
        onChoose={choose}
        questions={questions}
        files={<FileControls scenario={scenario} kept={kept} onOpen={open} onClose={isOpened ? close : undefined} />}
      />
      {problems && <ProblemList file={problems.file} problems={problems.list} onDismiss={() => setProblems(null)} />}
    </div>
  );
}

function FileControls({
  scenario,
  kept,
  onOpen,
  onClose,
}: {
  scenario: Scenario;
  kept: Question[];
  onOpen: (f: File) => void;
  onClose?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="group" role="group" aria-label="Recipe file">
      <button onClick={() => input.current?.click()} title="Open a recipe file (.json). You can also drop one on the window.">
        Open…
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onOpen(file);
        }}
      />
      {scenario.recipe && (
        <button onClick={() => saveFile({ ...scenario.recipe!, ask: kept }, slug(scenario.recipe!.name))} title="Save this recipe, with its questions, as a file">
          Save
        </button>
      )}
      {onClose && (
        <button onClick={onClose} title="Remove this recipe from the list">
          Close
        </button>
      )}
    </div>
  );
}

/** What's wrong with a file that didn't check, each problem with where it is. */
function ProblemList({ file, problems, onDismiss }: { file: string; problems: Problem[]; onDismiss: () => void }) {
  return (
    <div className="sheet" role="dialog" aria-label="Problems with the recipe">
      <h2>{file} can't be opened yet</h2>
      <p className="muted">
        {problems.length === 1 ? 'One thing to fix' : `${problems.length} things to fix`}. Edit the file, then open it again.
      </p>
      <ol className="problems">
        {problems.map((p, i) => (
          <li key={i}>
            {p.at && <code>{p.at}</code>}
            <span>{p.message}</span>
          </li>
        ))}
      </ol>
      <button onClick={onDismiss}>OK</button>
    </div>
  );
}

function Workspace({
  scenario,
  scenarios,
  onChoose,
  files,
  questions,
}: {
  scenario: Scenario;
  scenarios: Scenario[];
  onChoose: (id: string) => void;
  files: ReactNode;
  questions: QuestionProps;
}) {
  const { world, speed, setSpeed, apply, reset } = useSimulation(scenario.start, scenario.model, scenario.dt, scenario.speeds[1]?.value ?? 1, scenario.scheduled);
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
        {files}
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
        <Panel world={world} scenario={scenario} selected={selected} onInput={input} questions={questions} />
      </main>
    </div>
  );
}
