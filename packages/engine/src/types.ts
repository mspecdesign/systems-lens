// All state is plain, serialisable data. No classes, no functions, no DOM.
// The model follows Meadows' "Thinking in Systems": stocks, flows, and information links (influences).

export type Status = 'idle' | 'working' | 'ok' | 'strained' | 'failed' | 'done' | 'fogged';

export type Attr = string | number | boolean;

/** Reserved parameter: 0..1 fraction of the time a node can work. At 0 the node has stopped. Defaults to 1. */
export const AVAILABILITY = 'availability';

/**
 * A timed job running on a node: a survey, a repair, a print. While `remaining > 0` it is running;
 * at 0 it is done and waiting to be collected.
 *
 * Optional, for jobs a person has to tend:
 * - `started: false` means it hasn't begun: it starts once the node holds what its kind consumes.
 * - `holds` are points (seconds into the job) where it pauses until `attend` (a node with a
 *   schedule) is present: inserting nuts mid-print. With `attend`, a finished job also waits to be
 *   unloaded. `waiting` says it's paused for them.
 * - `repeat` starts the job again once it's done and collected: a machine on a standing job.
 */
export interface Task {
  kind: string;
  duration: number;
  remaining: number;
  started?: boolean;
  holds?: number[];
  attend?: string;
  waiting?: 'attendant';
  repeat?: boolean;
}

/** When someone or something is present: days of the week (0 = Monday) and seconds into the day. */
export interface Window {
  days: number[];
  from: number;
  to: number;
}

export interface Node {
  id: string;
  type: string;
  /** Derived from the rest of the state at the end of each tick. */
  status: Status;
  /** Accumulations, by quantity name. */
  stocks: Record<string, number>;
  /** Maximum stock, by quantity name. A quantity without a limit is unbounded. */
  limits: Record<string, number>;
  /** Base parameters, set by the skin and by inputs. */
  params: Record<string, number>;
  /** Parameters after influences have been applied. Derived each tick; this is what the tick reads. */
  effective: Record<string, number>;
  /** Process cycles per second last tick, by process id. */
  activity: Record<string, number>;
  task: Task | null;
  /** When this node is present. Outside these windows its processes don't run and it can't attend to jobs. Absent: always present. */
  schedule?: Window[];
  /** Known to exist but not yet modelled or observed. Fogged nodes take no part in processes, flows or influences. */
  fogged: boolean;
  /** Skin-specific data the engine never reads. */
  attrs: Record<string, Attr>;
}

/** Units of a quantity in transit along a delayed flow. */
export interface Parcel {
  due: number;
  amount: number;
}

/** A conserved transfer: what leaves `from` arrives at `to`. */
export interface FlowLink {
  kind: 'flow';
  id: string;
  from: string;
  to: string;
  quantity: string;
  /** Base maximum units per second. A flow with capacity 0 is a link that carries nothing. */
  capacity: number;
  /** Capacity after influences. Derived each tick; this is what the tick reads. */
  effectiveCapacity: number;
  /** Per unit sent, added to the sender's stocks, by quantity. Negative is a cost (e.g. haulage per tonne). */
  perUnit: Record<string, number>;
  /** Seconds in transit. 0 means arrival in the same tick. */
  delay: number;
  transit: Parcel[];
  /** Units per second sent last tick. */
  rate: number;
  /** Units per second that arrived last tick. */
  delivered: number;
}

/** What an influence reads from its source node. */
export type Read =
  | { stock: string }
  | { param: string }
  | { inflow: string }
  | { outflow: string }
  | { activity: string };

/** How an influence turns what it reads into what it writes. Points of a curve are sorted by x. */
export type Shape =
  | { type: 'linear'; gain: number; offset?: number }
  | { type: 'threshold'; at: number; below: number; above: number }
  | { type: 'curve'; points: [number, number][] };

/** The one parameter of a flow link an influence can write. */
export const CAPACITY = 'capacity';

/** Information, not material: a value read from node `from` governs a parameter of `to`. Nothing is conserved. */
export interface InfluenceLink {
  kind: 'influence';
  id: string;
  from: string;
  /** A node id, or a flow link id (then `write` must be `capacity`). */
  to: string;
  read: Read;
  write: string;
  shape: Shape;
  /** `add` contributes to the parameter; `multiply` scales it (conditions, gates). Effective = (base + sum(add)) * product(multiply). */
  mode: 'add' | 'multiply';
  /** Perception delay in seconds (first-order smoothing). 0 means immediate. */
  delay: number;
  /** The smoothed value of what was read. */
  perceived: number;
}

export type Link = FlowLink | InfluenceLink;

export interface World {
  /** Seconds since the world began. */
  time: number;
  /** Seeded RNG state (mulberry32). */
  rng: number;
  nodes: Node[];
  links: Link[];
  /** Stakeholder views of the system. The tick never reads these. */
  groupings: Grouping[];
  /** Definitions carried by the world itself, merged over the model's: so a system built from scratch, by inputs, is one self-contained document. */
  defs?: Defs;
  /** Seconds into the week (0 = Monday 00:00) at world time 0. Schedules are read against this. */
  clock?: number;
}

/** The data part of a model: what quantities, node types and task effects exist. */
export interface Defs {
  quantities?: Record<string, Quantity>;
  types?: Record<string, NodeType>;
  tasks?: Record<string, TaskEffect>;
}

/** How a view combines one quantity across a group's members. */
export type Combine = 'sum' | 'max' | 'min' | 'mean' | 'hide';

export interface Group {
  id: string;
  label?: string;
  /** Enclosing group in the same grouping. Absent means top level. */
  parent?: string;
}

/** One stakeholder's way of dividing the system: a tree of groups, and which group each node sits in. */
export interface Grouping {
  id: string;
  label?: string;
  groups: Group[];
  /** Node id -> group id. A node absent here is ungrouped (top level) in this view. */
  members: Record<string, string>;
  /** How this view combines each quantity. Falls back to the quantity's own default, then `sum`. */
  combine?: Record<string, Combine>;
  /** What this view cares about for each group, by group id. Defaults are worked out from the boundary. */
  outcomes?: Record<string, Measure[]>;
}

/**
 * Something a stakeholder measures a group by. `outflow` / `inflow`: units per second crossing the
 * boundary. `net`: net rate of change of a quantity inside (e.g. money). `activity`: cycles per second
 * of a process across members (e.g. shipping).
 */
export type Measure = { outflow: string } | { inflow: string } | { net: string } | { activity: string };

export interface WorldEvent {
  time: number;
  kind: string;
  nodeId?: string;
  from?: Status;
  to?: Status;
  message?: string;
}

/** A node converts its stocks: each cycle consumes `inputs` and produces `outputs`. Outputs may be negative (a cost). */
export interface Process {
  id: string;
  /** Name of the parameter holding the maximum cycles per second. */
  rate: string;
  inputs?: Record<string, number>;
  outputs?: Record<string, number>;
}

export interface NodeType {
  processes?: Process[];
}

/** What happens to a node when a task of some kind starts and completes. Data, so a skin can be authored without code. */
export interface TaskEffect {
  /** Taken from the node's stocks when the job starts; it won't start until they're there (filament, nuts). */
  consume?: Record<string, number>;
  /** Added to the node's stocks when the job completes (a printed housing). */
  produce?: Record<string, number>;
  /** Stocks set on completion (e.g. wear back to 0 on repair). */
  stocks?: Record<string, number>;
  /** Base parameters set. */
  params?: Record<string, number>;
  /** Clear the fog: the node is now observed, and takes part. */
  reveal?: boolean;
}

export interface Quantity {
  /** Short unit for labels: "t", "$", "h". */
  unit?: string;
  label?: string;
  /** Default way to combine this quantity across a group. Defaults to `sum`. */
  combine?: Combine;
  /** Can't be stored: unused, it's lost (a person's time). A full one never counts as backed up, and is never forecast to fill. */
  perishable?: boolean;
}

/** Handed to model callbacks so they can draw random numbers and log events without breaking determinism. */
export interface RuleContext {
  rng(): number;
  emit(event: Omit<WorldEvent, 'time'>): void;
}

/**
 * What a skin gives the engine. Callbacks receive the tick's private working copy of the
 * world and may mutate it; the input world passed to `tick` is never touched.
 */
export interface Model extends Defs {
  // Defs: declared quantities and node types (when present, `validate` rejects anything not
  // listed), and task effects (applied before `completeTask`). A world's own `defs` merge over these.
  /** Runs once per tick, after flows have moved. */
  update?(world: World, dt: number, ctx: RuleContext): void;
  /** Runs once when a task's timer reaches zero. */
  completeTask?(world: World, node: Node, task: Task, ctx: RuleContext): void;
}

export interface LayerCell {
  colour: string;
  label?: string;
  intensity?: number;
}

/** A lens over the map: a pure function of state. */
export type Layer = (world: World) => Map<string, LayerCell>;
