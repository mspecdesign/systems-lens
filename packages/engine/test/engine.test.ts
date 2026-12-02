import { describe, expect, it } from 'vitest';
import {
  advance,
  bottleneck,
  applyInput,
  collect,
  createWorld,
  dispatch,
  evaluateShape,
  findLoops,
  forecast,
  getLink,
  getNode,
  lookahead,
  measureValue,
  outcomeMeasures,
  reach,
  originNode,
  present,
  trace,
  until,
  summarise,
  timeInState,
  viewGraph,
  nextRandom,
  shapePolarity,
  tick,
  toWhys,
  validate,
  type FlowLink,
  type Input,
  type InfluenceLink,
  type Model,
  type World,
} from '../src';

const model: Model = {
  types: {
    maker: { processes: [{ id: 'make', rate: 'rate', outputs: { u: 1 } }] },
    taker: { processes: [{ id: 'take', rate: 'rate', inputs: { u: 1 } }] },
    converter: { processes: [{ id: 'convert', rate: 'rate', inputs: { a: 2 }, outputs: { b: 1, money: -3 } }] },
  },
};

/** src -> mid -> snk, plus a fogged node hanging off mid. */
function chain(): World {
  return createWorld({
    seed: 7,
    nodes: [
      { id: 'src', type: 'maker', params: { rate: 5 }, limits: { u: 50 } },
      { id: 'mid', type: 'store', limits: { u: 50 } },
      { id: 'snk', type: 'taker', params: { rate: 10 }, limits: { u: 50 } },
      { id: 'hidden', type: 'store', limits: { u: 50 }, fogged: true },
    ],
    links: [
      { kind: 'flow', from: 'src', to: 'mid', quantity: 'u', capacity: 10 },
      { kind: 'flow', from: 'mid', to: 'snk', quantity: 'u', capacity: 10 },
      { kind: 'flow', from: 'mid', to: 'hidden', quantity: 'u', capacity: 10 },
    ],
  });
}

const flow = (w: World, id: string) => getLink(w, id) as FlowLink;
const influence = (w: World, id: string) => getLink(w, id) as InfluenceLink;

describe('stocks and flows', () => {
  it('moves units from source to sink at the source rate', () => {
    const w = advance(chain(), 20, model).world;
    expect(flow(w, 'src->mid').rate).toBe(5);
    expect(flow(w, 'mid->snk').delivered).toBe(5);
    expect(getNode(w, 'snk').activity.take).toBe(5);
    expect(['src', 'mid', 'snk'].map((id) => getNode(w, id).status)).toEqual(['ok', 'ok', 'ok']);
  });

  it('carries nothing into fogged nodes', () => {
    const w = advance(chain(), 20, model).world;
    expect(flow(w, 'mid->hidden').rate).toBe(0);
    expect(getNode(w, 'hidden').stocks.u ?? 0).toBe(0);
    expect(getNode(w, 'hidden').status).toBe('fogged');
  });

  it('a stopped node backs up upstream and starves downstream', () => {
    let w = advance(chain(), 20, model).world;
    w = applyInput(w, { type: 'patch', nodeId: 'mid', patch: { params: { availability: 0 } } });
    w = advance(w, 40, model).world;
    expect(getNode(w, 'mid').status).toBe('failed');
    expect(getNode(w, 'mid').stocks.u).toBe(50);
    expect(getNode(w, 'src').status).toBe('strained');
    expect(getNode(w, 'snk').status).toBe('strained');
    expect(getNode(w, 'snk').stocks.u).toBe(0);
  });

  it('a process converts stocks, including a cost', () => {
    let w = createWorld({
      seed: 1,
      nodes: [{ id: 'c', type: 'converter', params: { rate: 1 }, stocks: { a: 10 } }],
      links: [],
    });
    w = advance(w, 3, model).world;
    const c = getNode(w, 'c');
    expect(c.stocks).toEqual({ a: 4, b: 3, money: -9 });
    w = advance(w, 10, model).world;
    expect(getNode(w, 'c').stocks).toEqual({ a: 0, b: 5, money: -15 }); // ran out of input
  });

  it('a delayed flow arrives after its delay, and conserves what it carries', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'store', stocks: { u: 100 } },
        { id: 'b', type: 'store' },
      ],
      links: [{ kind: 'flow', from: 'a', to: 'b', quantity: 'u', capacity: 2, delay: 5 }],
    });
    w = advance(w, 4, model).world;
    expect(getNode(w, 'b').stocks.u ?? 0).toBe(0);
    w = advance(w, 1, model).world;
    expect(getNode(w, 'b').stocks.u).toBe(2);

    for (let i = 0; i < 30; i++) {
      w = tick(w, 1, model);
      const inTransit = flow(w, 'a->b').transit.reduce((t, p) => t + p.amount, 0);
      expect(inTransit).toBeLessThanOrEqual(10);
      expect((getNode(w, 'a').stocks.u ?? 0) + (getNode(w, 'b').stocks.u ?? 0) + inTransit).toBe(100);
    }
  });
});

describe('influences', () => {
  /** A dependency: `user` only runs while `power` is up. */
  function gated(): World {
    return createWorld({
      seed: 1,
      nodes: [
        { id: 'power', type: 'store' },
        { id: 'user', type: 'maker', params: { rate: 2 } },
      ],
      links: [
        {
          kind: 'influence',
          from: 'power',
          to: 'user',
          read: { param: 'availability' },
          write: 'availability',
          mode: 'multiply',
          shape: { type: 'threshold', at: 1, below: 0, above: 1 },
        },
      ],
    });
  }

  it('a threshold influence works as a dependency', () => {
    let w = advance(gated(), 3, model).world;
    expect(getNode(w, 'user').stocks.u).toBe(6);

    w = applyInput(w, { type: 'patch', nodeId: 'power', patch: { params: { availability: 0 } } });
    w = advance(w, 3, model).world;
    expect(getNode(w, 'user').status).toBe('failed');
    expect(getNode(w, 'user').stocks.u).toBe(8); // one more tick ran before the outage was seen
  });

  it('add influences sum onto the base parameter', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'store', stocks: { u: 4 } },
        { id: 'b', type: 'store', params: { cost: 10 } },
      ],
      links: [
        { kind: 'influence', from: 'a', to: 'b', read: { stock: 'u' }, write: 'cost', shape: { type: 'linear', gain: 2, offset: 1 } },
        { kind: 'influence', id: 'flat', from: 'a', to: 'b', read: { stock: 'u' }, write: 'cost', shape: { type: 'curve', points: [[0, 0], [10, 100]] } },
      ],
    });
    expect(getNode(w, 'b').effective.cost).toBe(10 + 9 + 40);
    w = tick(w, 1, model);
    expect(getNode(w, 'b').params.cost).toBe(10);
  });

  it('a perception delay smooths what is read', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'store', stocks: { u: 0 } },
        { id: 'b', type: 'store' },
      ],
      links: [{ kind: 'influence', from: 'a', to: 'b', read: { stock: 'u' }, write: 'x', shape: { type: 'linear', gain: 1 }, delay: 10 }],
    });
    w = applyInput(w, { type: 'patch', nodeId: 'a', patch: { stocks: { u: 100 } } });
    w = tick(w, 1, model);
    expect(influence(w, 'a~>b.x').perceived).toBeCloseTo(10);
    w = advance(w, 60, model).world;
    expect(getNode(w, 'b').effective.x).toBeGreaterThan(99);
  });

  it('shapes evaluate and report polarity', () => {
    const curve = { type: 'curve' as const, points: [[0, 0], [1, 10], [2, 10]] as [number, number][] };
    expect(evaluateShape(curve, 0.5)).toBe(5);
    expect(evaluateShape(curve, -1)).toBe(0);
    expect(evaluateShape(curve, 5)).toBe(10);
    expect(shapePolarity(curve)).toBe(1);
    expect(shapePolarity({ type: 'curve', points: [[0, 0], [1, 1], [2, 0]] })).toBe(0);
    expect(shapePolarity({ type: 'threshold', at: 1, below: 1, above: 0 })).toBe(-1);
    expect(shapePolarity({ type: 'linear', gain: -2 })).toBe(-1);
  });
});

describe('feedback loops', () => {
  it('finds reinforcing and balancing loops, and ignores rings of flow alone', () => {
    const w = createWorld({
      seed: 1,
      nodes: ['a', 'b', 'c'].map((id) => ({ id, type: 'store' })),
      links: [
        { kind: 'flow', from: 'a', to: 'b', quantity: 'u', capacity: 1 },
        { kind: 'flow', from: 'b', to: 'a', quantity: 'u', capacity: 1 },
        { kind: 'influence', id: 'grow', from: 'b', to: 'a', read: { stock: 'u' }, write: 'x', shape: { type: 'linear', gain: 1 } },
        { kind: 'influence', id: 'brake', from: 'c', to: 'c', read: { stock: 'u' }, write: 'x', shape: { type: 'linear', gain: -1 } },
      ],
    });
    const loops = findLoops(w);
    expect(loops).toHaveLength(2);
    expect(loops).toContainEqual({ links: ['a->b', 'grow'], nodes: ['a', 'b'], polarity: 'reinforcing' });
    expect(loops).toContainEqual({ links: ['brake'], nodes: ['c'], polarity: 'balancing' });
  });
});

describe('purity and determinism', () => {
  it('tick does not modify its input', () => {
    const w = advance(chain(), 5, model).world;
    const before = JSON.stringify(w);
    tick(w, 1, model);
    expect(JSON.stringify(w)).toBe(before);
  });

  it('advance equals repeated ticks', () => {
    let w = chain();
    for (let i = 0; i < 100; i++) w = tick(w, 1, model);
    expect(advance(chain(), 100, model).world).toEqual(w);
  });

  it('scheduled inputs apply at tick boundaries', () => {
    const stop = { type: 'patch' as const, nodeId: 'mid', patch: { params: { availability: 0 } } };
    let manual = advance(chain(), 30, model).world;
    manual = applyInput(manual, stop);
    manual = advance(manual, 30, model).world;
    expect(advance(chain(), 60, model, { inputs: [{ at: 30, input: stop }] }).world).toEqual(manual);
  });

  it('rng is deterministic and in [0, 1)', () => {
    let a = 123;
    let b = 123;
    for (let i = 0; i < 100; i++) {
      const [va, na] = nextRandom(a);
      const [vb, nb] = nextRandom(b);
      expect(va).toBe(vb);
      expect(va).toBeGreaterThanOrEqual(0);
      expect(va).toBeLessThan(1);
      a = na;
      b = nb;
    }
  });
});

describe('tasks', () => {
  const withTasks: Model = {
    ...model,
    completeTask(_world, node, task) {
      node.attrs.finished = task.kind;
    },
  };

  it('runs a timed task through working, done and collect', () => {
    let w = dispatch(chain(), 'snk', { kind: 'job', duration: 5 });
    expect(() => dispatch(w, 'snk', { kind: 'job', duration: 5 })).toThrow();

    w = advance(w, 4, withTasks).world;
    expect(getNode(w, 'snk').status).toBe('working');
    expect(getNode(w, 'snk').attrs.finished).toBeUndefined();

    const result = advance(w, 1, withTasks);
    w = result.world;
    expect(getNode(w, 'snk').status).toBe('done');
    expect(getNode(w, 'snk').attrs.finished).toBe('job');
    expect(result.events).toContainEqual(expect.objectContaining({ kind: 'task-complete', nodeId: 'snk' }));

    w = collect(w, 'snk');
    expect(getNode(w, 'snk').task).toBeNull();
  });
});

describe('flow costs, influences on flows, and validation', () => {
  /** a -> b carrying u, with a per-unit charge, and a gate node whose stock throttles the flow. */
  function road(): World {
    return createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'store', stocks: { u: 100 } },
        { id: 'b', type: 'store' },
        { id: 'gate', type: 'store', stocks: { open: 1 } },
      ],
      links: [
        { kind: 'flow', from: 'a', to: 'b', quantity: 'u', capacity: 4, perUnit: { money: -2 } },
        {
          kind: 'influence',
          id: 'throttle',
          from: 'gate',
          to: 'a->b',
          read: { stock: 'open' },
          write: 'capacity',
          mode: 'multiply',
          shape: { type: 'linear', gain: 1 },
        },
      ],
    });
  }

  it('charges the sender per unit sent', () => {
    const w = advance(road(), 3, model).world;
    expect(getNode(w, 'b').stocks.u).toBe(12);
    expect(getNode(w, 'a').stocks.money).toBe(-24);
  });

  it('an influence can change a flow capacity', () => {
    let w = applyInput(road(), { type: 'patch', nodeId: 'gate', patch: { stocks: { open: 0.5 } } });
    w = advance(w, 2, model).world;
    expect(flow(w, 'a->b').effectiveCapacity).toBe(2);
    expect(flow(w, 'a->b').capacity).toBe(4);
    expect(flow(w, 'a->b').rate).toBe(2);

    w = applyInput(w, { type: 'patch', nodeId: 'gate', patch: { stocks: { open: 0 } } });
    w = advance(w, 2, model).world;
    expect(flow(w, 'a->b').rate).toBe(0);
    expect(getNode(w, 'b').stocks.u).toBe(4); // nothing more arrives while the road is closed
  });

  it('a loop can close through an influence on a flow', () => {
    const w = createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'store' },
        { id: 'b', type: 'store' },
      ],
      links: [
        { kind: 'flow', from: 'a', to: 'b', quantity: 'u', capacity: 1 },
        // The fuller b gets, the less it lets in: balancing.
        { kind: 'influence', id: 'full', from: 'b', to: 'a->b', read: { stock: 'u' }, write: 'capacity', shape: { type: 'linear', gain: -1 } },
      ],
    });
    expect(findLoops(w)).toEqual([{ links: ['full'], nodes: ['b'], polarity: 'balancing' }]);
  });

  it('validate reports unknown quantities, types and bad targets', () => {
    const strict: Model = { ...model, quantities: { u: {}, money: { unit: '$' } }, types: { store: {} } };
    expect(validate(road(), strict)).toEqual(['node gate stock: unknown quantity "open"', 'link throttle read: unknown quantity "open"']);

    const bad = createWorld({
      seed: 1,
      nodes: [{ id: 'a', type: 'stroe', stocks: { uu: 1 } }],
      links: [
        { kind: 'flow', from: 'a', to: 'a', quantity: 'u', capacity: 1 },
        { kind: 'influence', id: 'oops', from: 'a', to: 'a->a', read: { param: 'x' }, write: 'speed', shape: { type: 'linear', gain: 1 } },
      ],
    });
    expect(validate(bad, strict)).toEqual([
      'node a: unknown type "stroe"',
      'node a stock: unknown quantity "uu"',
      'link oops: an influence on a flow can only write "capacity", not "speed"',
    ]);
  });
});

describe('forecast', () => {
  it('reports time to empty and time to full at current rates', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'store', stocks: { u: 100 } },
        { id: 'b', type: 'store', limits: { u: 50 } },
      ],
      links: [{ kind: 'flow', from: 'a', to: 'b', quantity: 'u', capacity: 2 }],
    });
    expect(forecast(w, model)).toEqual([]); // nothing has moved yet, so no rates
    w = tick(w, 1, model);
    expect(forecast(w, model)).toEqual([
      { kind: 'stock', nodeId: 'b', quantity: 'u', level: 2, rate: 2, towards: 'full', eta: 24 },
      { kind: 'stock', nodeId: 'a', quantity: 'u', level: 98, rate: -2, towards: 'empty', eta: 49 },
    ]);
  });

  it('steady flow forecasts nothing', () => {
    const w = advance(chain(), 20, model).world;
    expect(forecast(w, model)).toEqual([]);
  });

  it('reports when a threshold on a stock will switch', () => {
    let w = createWorld({
      seed: 1,
      nodes: [{ id: 'm', type: 'maker', params: { rate: 2 } }],
      links: [
        {
          kind: 'influence',
          id: 'stop',
          from: 'm',
          to: 'm',
          read: { stock: 'u' },
          write: 'availability',
          mode: 'multiply',
          shape: { type: 'threshold', at: 10, below: 1, above: 0 },
        },
      ],
    });
    w = tick(w, 1, model);
    const [item] = forecast(w, model);
    expect(item).toEqual({
      kind: 'threshold',
      linkId: 'stop',
      target: 'm',
      param: 'availability',
      value: 2,
      at: 10,
      now: 1,
      after: 0,
      rate: 2,
      eta: 4,
    });
    w = advance(w, 4, model).world;
    expect(getNode(w, 'm').stocks.u).toBe(10);
    expect(getNode(tick(w, 1, model), 'm').status).toBe('failed'); // seen on the next tick, as forecast
  });
});

describe('groupings', () => {
  /** The chain, viewed as: all { up { src, mid }, snk }. `hidden` is ungrouped. */
  function grouped(combine?: Record<string, 'sum' | 'max' | 'min' | 'mean' | 'hide'>): World {
    const base = chain();
    return createWorld({
      seed: 7,
      nodes: base.nodes.map((n) => ({ id: n.id, type: n.type, params: n.params, limits: n.limits, fogged: n.fogged })),
      links: [
        { kind: 'flow', from: 'src', to: 'mid', quantity: 'u', capacity: 10 },
        { kind: 'flow', from: 'mid', to: 'snk', quantity: 'u', capacity: 10 },
        { kind: 'flow', from: 'mid', to: 'hidden', quantity: 'u', capacity: 10 },
      ],
      groupings: [
        {
          id: 'g',
          groups: [{ id: 'all' }, { id: 'up', parent: 'all' }],
          members: { src: 'up', mid: 'up', snk: 'all' },
          ...(combine ? { combine } : {}),
        },
      ],
    });
  }

  it('summarises a group as if it were one node', () => {
    const w = advance(grouped(), 20, model).world;
    const up = summarise(w, model, 'g').get('up')!;
    const level = (id: string) => getNode(w, id).stocks.u ?? 0;

    expect(up.members).toEqual(['src', 'mid']);
    expect(up.parent).toBe('all');
    expect(up.stocks.u).toBe(level('src') + level('mid'));
    expect(up.inbound).toEqual([]);
    expect(up.outbound).toEqual(['mid->snk']); // the fogged branch carries nothing, so isn't on the boundary
    expect(up.outcome.out).toEqual({ u: 5 });
    expect(up.outcome.net).toEqual({ u: 0 }); // steady: nothing inside is filling or draining
    expect(up.condition).toEqual({ worst: 'ok', counts: { ok: 2 } });
  });

  it('nests: a parent contains its children\'s members', () => {
    const all = summarise(advance(grouped(), 20, model).world, model, 'g').get('all')!;
    expect(all.children).toEqual(['up']);
    expect(all.members).toEqual(['src', 'mid', 'snk']);
    expect(all.outbound).toEqual([]);
  });

  it('condition keeps the worst member visible, and foresight belongs to members', () => {
    let w = advance(grouped(), 20, model).world;
    w = applyInput(w, { type: 'patch', nodeId: 'mid', patch: { params: { availability: 0 } } });
    w = advance(w, 3, model).world;
    const up = summarise(w, model, 'g').get('up')!;
    expect(up.condition.worst).toBe('failed');
    expect(up.condition.counts).toEqual({ failed: 1, ok: 1 });
    // mid has stopped but is still accepting from src: it's filling.
    expect(up.foresight).toContainEqual(expect.objectContaining({ kind: 'stock', nodeId: 'mid', towards: 'full' }));
    expect(summarise(w, model, 'g').get('all')!.foresight.length).toBeGreaterThanOrEqual(up.foresight.length);
  });

  it('combines stocks by the view\'s rule, then the quantity\'s default, then sum', () => {
    const levels = (w: World) => ['src', 'mid'].map((id) => getNode(w, id).stocks.u ?? 0);
    const stocksUnder = (w: World, m: Model) => summarise(w, m, 'g').get('up')!.stocks;

    let w = applyInput(grouped(), { type: 'patch', nodeId: 'src', patch: { stocks: { u: 30 } } });
    w = applyInput(w, { type: 'patch', nodeId: 'mid', patch: { stocks: { u: 10 } } });
    expect(levels(w)).toEqual([30, 10]);

    expect(stocksUnder(w, model)).toEqual({ u: 40 });
    expect(stocksUnder(w, { ...model, quantities: { u: { combine: 'mean' } } })).toEqual({ u: 20 });

    const viewMax = { ...w, groupings: grouped({ u: 'max' }).groupings };
    expect(stocksUnder(viewMax, { ...model, quantities: { u: { combine: 'mean' } } })).toEqual({ u: 30 });
    const viewHide = { ...w, groupings: grouped({ u: 'hide' }).groupings };
    expect(stocksUnder(viewHide, model)).toEqual({});
  });

  it('a collapsed group stands in for its members, and opening it shows them', () => {
    const w = advance(grouped(), 20, model).world;

    expect(viewGraph(w, 'g')).toEqual({
      items: [
        { kind: 'group', id: 'all' },
        { kind: 'node', id: 'hidden' },
      ],
      edges: [],
    });

    expect(viewGraph(w, 'g', ['all'])).toEqual({
      items: [
        { kind: 'group', id: 'up' },
        { kind: 'node', id: 'snk' },
        { kind: 'node', id: 'hidden' },
      ],
      edges: [{ from: 'up', to: 'snk', kind: 'flow', quantity: 'u', links: ['mid->snk'], rate: 5 }],
    });

    expect(viewGraph(w, 'g', ['all', 'up']).edges.map((e) => `${e.from}->${e.to}`)).toEqual(['src->mid', 'mid->snk']);
  });

  it('validate checks groupings', () => {
    const w = {
      ...chain(),
      groupings: [
        {
          id: 'bad',
          groups: [{ id: 'a', parent: 'b' }, { id: 'b', parent: 'a' }, { id: 'c', parent: 'nope' }, { id: 'src' }],
          members: { ghost: 'a', mid: 'zzz' },
        },
      ],
    };
    expect(validate(w, {})).toEqual([
      'grouping bad: group "src" has the same id as a node',
      'grouping bad: group "a" is inside itself',
      'grouping bad: group "b" is inside itself',
      'grouping bad: group "c" has missing parent "nope"',
      'grouping bad: member "ghost" is not a node',
      'grouping bad: node "mid" is in missing group "zzz"',
    ]);
  });
});

describe('trace', () => {
  it('a full input buffer or unused time is not a backlog: a starved bench traces to what it is short of', () => {
    // A bench uses a person's time (perishable) and parts; its buffers of both are full, its glue has run out.
    const bench: Model = {
      quantities: { time: { perishable: true } },
      types: { bench: { processes: [{ id: 'make', rate: 'rate', inputs: { time: 60, part: 1, glue: 1 }, outputs: { done: 1 } }] } },
    };
    const w = createWorld({
      seed: 1,
      nodes: [
        { id: 'glue', type: 'store', stocks: { glue: 0 } },
        { id: 'bench', type: 'bench', params: { rate: 1 }, stocks: { time: 60, part: 2 }, limits: { time: 60, part: 2 } },
      ],
      links: [{ kind: 'flow', id: 'glue-in', from: 'glue', to: 'bench', quantity: 'glue', capacity: 10 }],
    });
    expect(trace(tick(w, 1, bench), bench, 'bench')).toEqual([
      { kind: 'node', id: 'bench', reason: 'empty', quantity: 'glue' },
      { kind: 'link', id: 'glue-in', reason: 'flow', quantity: 'glue' },
      { kind: 'node', id: 'glue', reason: 'empty', quantity: 'glue' },
    ]);
  });

  it('follows a dependency back to the node that stopped', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'power', type: 'store' },
        { id: 'user', type: 'maker', params: { rate: 2 } },
      ],
      links: [
        {
          kind: 'influence',
          id: 'needs-power',
          from: 'power',
          to: 'user',
          read: { param: 'availability' },
          write: 'availability',
          mode: 'multiply',
          shape: { type: 'threshold', at: 1, below: 0, above: 1 },
        },
      ],
    });
    w = applyInput(w, { type: 'patch', nodeId: 'power', patch: { params: { availability: 0 } } });
    w = advance(w, 2, model).world;
    expect(trace(w, model, 'user')).toEqual([
      { kind: 'node', id: 'user', reason: 'stopped' },
      { kind: 'link', id: 'needs-power', reason: 'influence' },
      { kind: 'node', id: 'power', reason: 'stopped' },
      { kind: 'node', id: 'power', reason: 'set' },
    ]);
  });

  it('follows starvation upstream to a closed flow, and on to what closed it', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'store', stocks: { u: 100 } },
        { id: 'b', type: 'taker', params: { rate: 10 } },
        { id: 'gate', type: 'store', stocks: { open: 0 } },
      ],
      links: [
        { kind: 'flow', from: 'a', to: 'b', quantity: 'u', capacity: 4 },
        {
          kind: 'influence',
          id: 'throttle',
          from: 'gate',
          to: 'a->b',
          read: { stock: 'open' },
          write: 'capacity',
          mode: 'multiply',
          shape: { type: 'linear', gain: 1 },
        },
      ],
    });
    w = advance(w, 3, model).world;
    expect(trace(w, model, 'b')).toEqual([
      { kind: 'node', id: 'b', reason: 'empty', quantity: 'u' },
      { kind: 'link', id: 'a->b', reason: 'closed', quantity: 'u' },
      { kind: 'link', id: 'throttle', reason: 'influence' },
      { kind: 'node', id: 'gate', reason: 'level', quantity: 'open' },
    ]);
    expect(originNode(w, trace(w, model, 'b'))).toBe('gate');
  });

  it('follows a backed-up stock downstream to whatever stopped', () => {
    let w = advance(chain(), 20, model).world;
    w = applyInput(w, { type: 'patch', nodeId: 'mid', patch: { params: { availability: 0 } } });
    w = advance(w, 40, model).world;
    expect(trace(w, model, 'src')).toEqual([
      { kind: 'node', id: 'src', reason: 'full', quantity: 'u' },
      { kind: 'link', id: 'src->mid', reason: 'flow', quantity: 'u' },
      { kind: 'node', id: 'mid', reason: 'full', quantity: 'u' },
      { kind: 'node', id: 'mid', reason: 'stopped' },
      { kind: 'node', id: 'mid', reason: 'set' },
    ]);
    expect(trace(w, model, 'mid->snk')).toEqual([
      { kind: 'link', id: 'mid->snk', reason: 'flow', quantity: 'u' },
      { kind: 'node', id: 'mid', reason: 'stopped' },
      { kind: 'node', id: 'mid', reason: 'set' },
    ]);
  });

  it('a healthy node has no trail', () => {
    const w = advance(chain(), 20, model).world;
    expect(trace(w, model, 'mid')).toEqual([]);
    expect(trace(w, model, 'src->mid')).toEqual([]);
  });
});

describe('toWhys', () => {
  it('makes every crumb a why, folding influences into the step they lead to', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'store', stocks: { u: 100 } },
        { id: 'b', type: 'taker', params: { rate: 10 } },
        { id: 'gate', type: 'store', stocks: { open: 0 } },
      ],
      links: [
        { kind: 'flow', from: 'a', to: 'b', quantity: 'u', capacity: 4 },
        {
          kind: 'influence',
          id: 'throttle',
          from: 'gate',
          to: 'a->b',
          read: { stock: 'open' },
          write: 'capacity',
          mode: 'multiply',
          shape: { type: 'linear', gain: 1 },
        },
      ],
    });
    w = advance(w, 3, model).world;
    expect(toWhys(w, trace(w, model, 'b'))).toEqual({
      problem: { crumb: { kind: 'node', id: 'b', reason: 'empty', quantity: 'u' } },
      whys: [
        { crumb: { kind: 'link', id: 'a->b', reason: 'closed', quantity: 'u' } },
        {
          crumb: { kind: 'node', id: 'gate', reason: 'level', quantity: 'open' },
          via: { kind: 'link', id: 'throttle', reason: 'influence' },
        },
      ],
    });
  });

  it('marks which way a flow step points', () => {
    let w = advance(chain(), 20, model).world;
    w = applyInput(w, { type: 'patch', nodeId: 'mid', patch: { params: { availability: 0 } } });
    w = advance(w, 40, model).world;
    expect(toWhys(w, trace(w, model, 'src'))!.whys[0]).toMatchObject({ toward: 'downstream' });
    expect(toWhys(w, trace(w, model, 'snk'))!.whys[0]).toMatchObject({ toward: 'upstream' });
    expect(toWhys(w, [])).toBeUndefined();
  });
});

describe('reach', () => {
  const wearing: Model = {
    types: {
      ...model.types,
      wearing: { processes: [{ id: 'make', rate: 'rate', outputs: { u: 1, wear: 0.001 } }] }, // 200 s of life at 5/s
    },
  };
  const breakdown = (id: string) => ({
    kind: 'influence' as const,
    id: `${id}.breakdown`,
    from: id,
    to: id,
    read: { stock: 'wear' },
    write: 'availability',
    mode: 'multiply' as const,
    shape: { type: 'threshold' as const, at: 1, below: 1, above: 0 },
  });

  /** Two wearing suppliers feeding one consumer that only needs one of them. */
  function redundant(): World {
    return createWorld({
      seed: 1,
      nodes: [
        { id: 'a1', type: 'wearing', params: { rate: 5 }, stocks: { wear: 0 } },
        { id: 'a2', type: 'wearing', params: { rate: 5 }, stocks: { wear: 0 } },
        { id: 'snk', type: 'taker', params: { rate: 5 }, limits: { u: 10 } },
      ],
      links: [
        { kind: 'flow', from: 'a1', to: 'snk', quantity: 'u', capacity: 5 },
        { kind: 'flow', from: 'a2', to: 'snk', quantity: 'u', capacity: 5 },
        breakdown('a1'),
        breakdown('a2'),
      ],
      groupings: [{ id: 'g', groups: [{ id: 'all' }], members: { a1: 'all', a2: 'all', snk: 'all' } }],
    });
  }

  it('an issue with a spare path behind it does not reach the outcome', () => {
    const w = advance(redundant(), 5, wearing).world;
    expect(outcomeMeasures(w, wearing, 'g', 'all')).toEqual([{ activity: 'take' }]);
    const results = reach(w, wearing, 'g', 'all', { horizon: 120 });
    const a1 = results.find((r) => r.item.kind === 'threshold' && r.item.linkId === 'a1.breakdown')!;
    expect(a1.forced).toBe(true);
    expect(a1.cover).toBeUndefined(); // a2 carries the load
    expect(a1.impact).toBeUndefined();
  });

  it('a single path with no buffer reaches the outcome at once', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'wearing', params: { rate: 5 }, stocks: { wear: 0 } },
        { id: 'snk', type: 'taker', params: { rate: 5 }, limits: { u: 10 } },
      ],
      links: [{ kind: 'flow', from: 'a', to: 'snk', quantity: 'u', capacity: 5 }, breakdown('a')],
      groupings: [{ id: 'g', groups: [{ id: 'all' }], members: { a: 'all', snk: 'all' } }],
    });
    w = advance(w, 5, wearing).world;
    const [r] = reach(w, wearing, 'g', 'all', { horizon: 120 });
    expect(r!.cover).toBeLessThanOrEqual(2);
    expect(r!.impact).toBeCloseTo(r!.item.eta! + r!.cover!);
  });

  it('the forward look finds a shortfall where nothing has failed', () => {
    // A buffer covers a gap between supply (3/s) and demand (5/s) until it runs out.
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'src', type: 'maker', params: { rate: 3 } },
        { id: 'buf', type: 'store', stocks: { u: 20 } },
        { id: 'snk', type: 'taker', params: { rate: 5 } },
      ],
      links: [
        { kind: 'flow', from: 'src', to: 'buf', quantity: 'u', capacity: 10 },
        { kind: 'flow', from: 'buf', to: 'snk', quantity: 'u', capacity: 5 },
      ],
      groupings: [{ id: 'g', groups: [{ id: 'all' }], members: { src: 'all', buf: 'all', snk: 'all' } }],
    });
    w = advance(w, 3, model).world;
    const ahead = lookahead(w, model, 'g', 'all', { horizon: 120 });
    expect(ahead.at).toBeGreaterThan(5);
    expect(ahead.at).toBeLessThan(15);
    expect(ahead.trails).toEqual([]); // nothing broke: the buffer just ran out
    expect(ahead.world!.nodes.every((n) => n.status === 'ok')).toBe(true);
  });

  it('an outcome a view chooses is the one measured', () => {
    const w = advance(redundant(), 5, wearing).world;
    const custom = { ...w, groupings: [{ ...w.groupings[0]!, outcomes: { all: [{ net: 'wear' }] } }] };
    expect(outcomeMeasures(custom, wearing, 'g', 'all')).toEqual([{ net: 'wear' }]);
    expect(measureValue(custom, wearing, new Set(['a1', 'a2', 'snk']), { net: 'wear' })).toBeGreaterThan(0);
  });
});

describe('structural edits', () => {
  const g = (w: World) => w.groupings[0]!;
  /** a -> b -> c, all in group 'all'. */
  function line(): World {
    return createWorld({
      seed: 1,
      nodes: [
        { id: 'a', type: 'maker', params: { rate: 2 } },
        { id: 'b', type: 'store', stocks: { u: 7 } },
        { id: 'c', type: 'taker', params: { rate: 5 } },
      ],
      links: [
        { kind: 'flow', from: 'a', to: 'b', quantity: 'u', capacity: 5 },
        { kind: 'flow', from: 'b', to: 'c', quantity: 'u', capacity: 5 },
      ],
      groupings: [{ id: 'g', groups: [{ id: 'all' }], members: { a: 'all', b: 'all', c: 'all' } }],
    });
  }

  it('adds and removes nodes and links, keeping the world consistent', () => {
    let w = applyInput(line(), { type: 'addNode', node: { id: 'd', type: 'taker', params: { rate: 1 } }, group: { g: 'all' } });
    w = applyInput(w, { type: 'addLink', link: { kind: 'flow', from: 'b', to: 'd', quantity: 'u', capacity: 1 } });
    expect(g(w).members.d).toBe('all');
    w = tick(w, 1, model); // b holds 7: 5 go to c first (array order), 1 to d
    expect(flow(w, 'b->d').rate).toBe(1);

    w = applyInput(w, { type: 'removeNode', nodeId: 'd' });
    expect(w.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(w.links.map((l) => l.id)).toEqual(['a->b', 'b->c']); // its links went with it
    expect(g(w).members.d).toBeUndefined();
  });

  it('refuses an edit that would leave the world broken', () => {
    expect(() => applyInput(line(), { type: 'addLink', link: { kind: 'flow', from: 'a', to: 'nowhere', quantity: 'u', capacity: 1 } })).toThrow(/missing node/);
    expect(() => applyInput(line(), { type: 'addNode', node: { id: 'a->b', type: 'store' } })).toThrow(/duplicate id "a->b"/);
    expect(() => applyInput(line(), { type: 'setGrouping', grouping: { id: 'h', groups: [], members: { a: 'nope' } } })).toThrow(/missing group/);
  });

  it('removing a flow removes the influences that acted on it', () => {
    let w = applyInput(line(), {
      type: 'addLink',
      link: { kind: 'influence', id: 'cap', from: 'c', to: 'a->b', read: { stock: 'u' }, write: 'capacity', shape: { type: 'linear', gain: 1 } },
    });
    w = applyInput(w, { type: 'removeLink', linkId: 'a->b' });
    expect(w.links.map((l) => l.id)).toEqual(['b->c']);
  });

  it('refines a node into components: links move, stocks are handed over, groupings follow', () => {
    let w = advance(line(), 5, model).world;
    const held = getNode(w, 'b').stocks.u!;
    w = applyInput(w, {
      type: 'refine',
      refine: {
        nodeId: 'b',
        groupId: 'b-parts',
        add: [
          { id: 'b-in', type: 'store' },
          { id: 'b-out', type: 'store' },
        ],
        links: [{ kind: 'flow', from: 'b-in', to: 'b-out', quantity: 'u', capacity: 5 }],
        reattach: { 'a->b': 'b-in', 'b->c': 'b-out' },
        keep: false,
        handover: { u: 'b-out' },
      },
    });
    expect(w.nodes.map((n) => n.id)).toEqual(['a', 'c', 'b-in', 'b-out']);
    expect(getNode(w, 'b-out').stocks.u).toBe(held); // nothing lost
    expect(flow(w, 'a->b').to).toBe('b-in'); // same link, same id, new end
    expect(g(w).groups).toEqual([{ id: 'all' }, { id: 'b-parts', parent: 'all' }]);
    expect(g(w).members).toEqual({ a: 'all', c: 'all', 'b-in': 'b-parts', 'b-out': 'b-parts' });

    // From outside, the refined part still looks like b did.
    w = advance(w, 20, model).world;
    expect(viewGraph(w, 'g', ['all']).edges.map((e) => `${e.from}->${e.to}:${e.rate}`)).toEqual(['a->b-parts:2', 'b-parts->c:2']);
  });

  it('refuses a refinement that would strand links or lose stock', () => {
    const base = { nodeId: 'b', groupId: 'parts', add: [{ id: 'p', type: 'store' }], keep: false };
    expect(() => applyInput(line(), { type: 'refine', refine: { ...base, reattach: { 'a->b': 'p' } } })).toThrow(/still attached.*b->c/);
    expect(() => applyInput(line(), { type: 'refine', refine: { ...base, reattach: { 'a->b': 'p', 'b->c': 'p' } } })).toThrow(/hand u over/);
    expect(() => applyInput(line(), { type: 'refine', refine: { ...base, groupId: 'all' } })).toThrow(/already in use/);
  });

  it('task effects are data: reveal and set stocks', () => {
    const tasks: Model = {
      ...model,
      tasks: { look: { reveal: true, stocks: { u: 0 } } },
    };
    let w = applyInput(line(), { type: 'patch', nodeId: 'b', patch: { fogged: true } });
    w = dispatch(w, 'b', { kind: 'look', duration: 2 });
    const { world, events } = advance(w, 2, tasks);
    const b = getNode(world, 'b');
    expect(b.fogged).toBe(false);
    expect(b.stocks.u).toBe(2); // reset to 0 at completion, then this tick's arrivals (2/s) land
    expect(events).toContainEqual(expect.objectContaining({ kind: 'task-complete', nodeId: 'b', message: 'look' }));
  });
});

describe('why so soon?', () => {
  it('additions come before multipliers: (base + adds) x multipliers', () => {
    const w = createWorld({
      seed: 1,
      nodes: [
        { id: 'src', type: 'store', stocks: { u: 3 } },
        { id: 'tgt', type: 'store', params: { x: 2 } },
      ],
      links: [
        { kind: 'influence', id: 'add', from: 'src', to: 'tgt', read: { stock: 'u' }, write: 'x', shape: { type: 'linear', gain: 1 } },
        { kind: 'influence', id: 'mul', from: 'src', to: 'tgt', read: { stock: 'u' }, write: 'x', mode: 'multiply', shape: { type: 'linear', gain: 0, offset: 2 } },
      ],
    });
    expect(getNode(w, 'tgt').effective.x).toBe((2 + 3) * 2);
  });

  it('a level reached early is followed to the condition that sped it up, and on to what drives that', () => {
    const wearing: Model = {
      types: { part: { processes: [{ id: 'wear', rate: 'rate', outputs: { wear: 0.1 } }] }, store: {} },
    };
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'part', type: 'part', params: { rate: 1 }, stocks: { wear: 0 } },
        { id: 'feed', type: 'store', params: { harsh: 0 } },
        { id: 'cause', type: 'store', params: { setting: 4 } },
      ],
      links: [
        { kind: 'influence', id: 'stop', from: 'part', to: 'part', read: { stock: 'wear' }, write: 'availability', mode: 'multiply', shape: { type: 'threshold', at: 1, below: 1, above: 0 } },
        { kind: 'influence', id: 'speed', from: 'feed', to: 'part', read: { param: 'harsh' }, write: 'rate', mode: 'multiply', shape: { type: 'linear', gain: 1, offset: 1 } },
        { kind: 'influence', id: 'drive', from: 'cause', to: 'feed', read: { param: 'setting' }, write: 'harsh', shape: { type: 'linear', gain: 0.25 } },
      ],
    });
    w = advance(w, 6, wearing).world; // rate (1 + 0) x (1 + harsh 1) = 2/s of cycles: 0.2 wear/s, stopped at 5 s
    expect(getNode(w, 'part').status).toBe('failed');
    expect(trace(w, wearing, 'part')).toEqual([
      { kind: 'node', id: 'part', reason: 'stopped' },
      { kind: 'link', id: 'stop', reason: 'influence' },
      { kind: 'node', id: 'part', reason: 'level', quantity: 'wear' },
      { kind: 'node', id: 'part', reason: 'faster', quantity: 'wear', factor: 2 },
      { kind: 'link', id: 'speed', reason: 'influence' },
      { kind: 'node', id: 'feed', reason: 'reading', param: 'harsh', value: 1 },
      { kind: 'link', id: 'drive', reason: 'influence' },
      { kind: 'node', id: 'cause', reason: 'reading', param: 'setting', value: 4 },
    ]);
  });
});

describe('bottleneck (theory of constraints)', () => {
  const all = (ids: string[]) => [{ id: 'g', groups: [{ id: 'all' }], members: Object.fromEntries(ids.map((id) => [id, 'all'])) }];

  it('the slowest step on the only path is the constraint', () => {
    const w = advance(
      createWorld({
        seed: 1,
        nodes: [
          { id: 'src', type: 'maker', params: { rate: 10 }, limits: { u: 50 } },
          { id: 'mid', type: 'store', limits: { u: 50 } },
          { id: 'snk', type: 'taker', params: { rate: 4 }, limits: { u: 50 } },
        ],
        links: [
          { kind: 'flow', from: 'src', to: 'mid', quantity: 'u', capacity: 20 },
          { kind: 'flow', from: 'mid', to: 'snk', quantity: 'u', capacity: 20 },
        ],
        groupings: all(['src', 'mid', 'snk']),
      }),
      120, // long enough for everything upstream of the slow taker to back up and settle
      model,
    ).world;
    expect(bottleneck(w, model, 'g', 'all')).toEqual({
      limited: true,
      constraints: [{ element: { kind: 'process', nodeId: 'snk', process: 'take' }, rate: 4, capacity: 4, reason: 'at-capacity' }],
    });
  });

  it('a saturated branch with a spare parallel path is not the constraint', () => {
    const w = advance(
      createWorld({
        seed: 1,
        nodes: [
          { id: 'src', type: 'maker', params: { rate: 8 } },
          { id: 'snk', type: 'taker', params: { rate: 20 } },
        ],
        links: [
          { kind: 'flow', id: 'narrow', from: 'src', to: 'snk', quantity: 'u', capacity: 5 },
          { kind: 'flow', id: 'wide', from: 'src', to: 'snk', quantity: 'u', capacity: 10 },
        ],
        groupings: all(['src', 'snk']),
      }),
      20,
      model,
    ).world;
    expect(flow(w, 'narrow').rate).toBe(5); // flat out...
    expect(bottleneck(w, model, 'g', 'all')).toEqual({
      limited: true,
      constraints: [{ element: { kind: 'process', nodeId: 'src', process: 'make' }, rate: 8, capacity: 8, reason: 'at-capacity' }],
    }); // ...but the source is what limits throughput
  });

  it('a closed flow is the constraint', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'src', type: 'maker', params: { rate: 4 }, limits: { u: 100 } },
        { id: 'snk', type: 'taker', params: { rate: 10 } },
        { id: 'gate', type: 'store', stocks: { open: 1 } },
      ],
      links: [
        { kind: 'flow', from: 'src', to: 'snk', quantity: 'u', capacity: 5 },
        { kind: 'influence', from: 'gate', to: 'src->snk', read: { stock: 'open' }, write: 'capacity', mode: 'multiply', shape: { type: 'linear', gain: 1 } },
      ],
      groupings: all(['src', 'snk', 'gate']),
    });
    w = advance(applyInput(advance(w, 10, model).world, { type: 'patch', nodeId: 'gate', patch: { stocks: { open: 0 } } }), 5, model).world;
    expect(bottleneck(w, model, 'g', 'all').constraints).toEqual([
      { element: { kind: 'flow', linkId: 'src->snk' }, rate: 0, capacity: 0, reason: 'closed' },
    ]);
  });

  it('not limited when there is spare capacity all the way through', () => {
    const w = { ...chain(), groupings: all(['src', 'mid', 'snk']) }; // nothing has flowed yet
    expect(bottleneck(w, model, 'g', 'all')).toEqual({ limited: false, constraints: [] });
  });

  it('the forward look names the constraint when a shortfall has no failure to trace', () => {
    let w = createWorld({
      seed: 1,
      nodes: [
        { id: 'src', type: 'maker', params: { rate: 3 } },
        { id: 'buf', type: 'store', stocks: { u: 20 } },
        { id: 'snk', type: 'taker', params: { rate: 5 } },
      ],
      links: [
        { kind: 'flow', from: 'src', to: 'buf', quantity: 'u', capacity: 10 },
        { kind: 'flow', from: 'buf', to: 'snk', quantity: 'u', capacity: 5 },
      ],
      groupings: all(['src', 'buf', 'snk']),
    });
    w = advance(w, 3, model).world;
    const ahead = lookahead(w, model, 'g', 'all', { horizon: 120 });
    expect(ahead.trails).toEqual([]);
    expect(ahead.constraints).toEqual([
      { element: { kind: 'process', nodeId: 'src', process: 'make' }, rate: 3, capacity: 3, reason: 'at-capacity' },
    ]);
  });
});

describe('jobs, hold points and schedules', () => {
  const H = 3600;
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  /** One printer, one person who's around 06:00-07:00 and 18:00-20:00. The clock starts Monday 18:00. */
  function shop(): World {
    let w = createWorld({
      seed: 1,
      clock: 18 * H,
      defs: {
        quantities: { pla: { unit: 'g' }, part: {}, time: { unit: 's' } },
        types: { machine: {}, person: { processes: [{ id: 'work', rate: 'rate', outputs: { time: 1 } }] } },
        tasks: { print: { consume: { pla: 10 }, produce: { part: 1 } } },
      },
      nodes: [
        { id: 'p', type: 'machine', stocks: { pla: 100 } },
        {
          id: 'me',
          type: 'person',
          params: { rate: 1 },
          limits: { time: 60 },
          schedule: [
            { days: everyDay, from: 6 * H, to: 7 * H },
            { days: everyDay, from: 18 * H, to: 20 * H },
          ],
        },
      ],
      links: [],
    });
    w = dispatch(w, 'p', { kind: 'print', duration: 10 * H, holds: [3 * H], attend: 'me', repeat: true });
    return w;
  }
  const at = (w: World, seconds: number) => advance(w, seconds, {}, { dt: 60 }).world;
  const p = (w: World) => getNode(w, 'p');

  it('time in state: where a day goes for the printer and the person', () => {
    // Monday 18:00 for 24 h: prints 3 h to the hold at 21:00, paused for the person until 06:00,
    // prints the last 7 h, finishes at 13:00, waits to be unloaded until 18:00.
    const r = timeInState(shop(), {}, { horizon: 24 * H });
    expect(r.time).toBe(24 * H);
    const near = (a: number | undefined, b: number) => expect(Math.abs((a ?? 0) - b)).toBeLessThanOrEqual(120);
    near(r.nodes.p!.running, 10 * H);
    near(r.nodes.p!.held, 9 * H);
    near(r.nodes.p!.unload, 5 * H);
    expect(r.nodes.me).toMatchObject({ present: 3 * H, absent: 21 * H });
  });

  it('time in state: a job short of material says what it waits for, and a stop condition ends the run', () => {
    let w = shop();
    w = applyInput(w, { type: 'patch', nodeId: 'p', patch: { stocks: { pla: 0 } } }); // before the job could start
    const r = timeInState(w, {}, { horizon: H, until: (x) => x.time >= 30 * 60 });
    expect(r.time).toBe(30 * 60);
    expect(r.nodes.p).toEqual({ 'waiting:pla': 30 * 60 });
  });

  it('starts when its material is there, and consumes it', () => {
    const w = at(shop(), 60);
    expect(p(w).task).toMatchObject({ started: true });
    expect(p(w).stocks.pla).toBe(90);
    expect(p(w).status).toBe('working');
  });

  it('pauses at a hold point until the person is there', () => {
    let w = at(shop(), 3 * H + 60); // 21:01 Monday: hold reached, nobody around since 20:00
    expect(p(w).task).toMatchObject({ waiting: 'attendant' });
    expect(p(w).status).toBe('strained');
    expect(trace(w, {}, 'p')).toEqual([
      { kind: 'node', id: 'p', reason: 'held' },
      { kind: 'node', id: 'me', reason: 'absent' },
    ]);

    w = at(w, 9 * H - 120); // 05:59 Tuesday: still waiting
    expect(p(w).task!.waiting).toBe('attendant');
    w = at(w, 2 * 60); // 06:01: released and running again
    expect(p(w).task!.waiting).toBeUndefined();
    expect(p(w).status).toBe('working');
  });

  it('a finished job waits to be unloaded, then repeats', () => {
    let w = at(shop(), 19 * H + 60); // 7 h left after 06:00 resume: done 13:00 Tuesday; now 13:01
    expect(p(w).stocks.part).toBe(1);
    expect(p(w).status).toBe('done');
    expect(p(w).task!.waiting).toBe('attendant');

    w = at(w, 5 * H); // 18:01 Tuesday: unloaded, started again
    expect(p(w).task).toMatchObject({ started: true, remaining: 10 * H - 60 });
    expect(p(w).stocks.pla).toBe(80);
  });

  it('until: run the real tick until something is true', () => {
    const { at: when } = until(shop(), {}, (w) => (getNode(w, 'p').stocks.part ?? 0) >= 2);
    // Two cycles of start at 18:00, hold at 21:00 until 06:00, done at 13:00, unload at 18:00: 43 h, then the second finishes at 13:00 Wednesday.
    expect(when).toBe(43 * H);
  });

  it('a person only works while present', () => {
    const w = shop();
    const me = getNode(w, 'me');
    expect(present(w, me, 0)).toBe(true); // Monday 18:00
    expect(present(w, me, 3 * H)).toBe(false); // 21:00
    expect(present(w, me, 12 * H + 30 * 60)).toBe(true); // Tuesday 06:30
    // With nowhere for the time to go, it would bank up to its limit; uncapped, it shows the gate plainly.
    const uncapped = { ...w, nodes: w.nodes.map((n) => (n.id === 'me' ? { ...n, limits: {} } : n)) };
    expect(getNode(at(uncapped, 18 * H), 'me').activity.work ?? 0).toBe(0); // 12:00 Tuesday
    expect(getNode(at(uncapped, 12 * H + 30 * 60), 'me').activity.work).toBe(1); // 06:30 Tuesday
  });

  it('a running job can be set up part-way through, as on a printer screen', () => {
    const w = dispatch(
      createWorld({ seed: 1, nodes: [{ id: 'q', type: 'machine' }], links: [] }),
      'q',
      { kind: 'print', duration: 10 * H, remaining: 2 * H },
    );
    expect(getNode(w, 'q').task).toMatchObject({ started: true, remaining: 2 * H });
  });
});

describe('building from nothing, by inputs', () => {
  it('an empty world becomes a working system through definitions and edits alone', () => {
    const inputs: Input[] = [
      {
        type: 'define',
        defs: {
          quantities: { sheet: {}, blank: {} },
          types: { cutter: { processes: [{ id: 'cut', rate: 'rate', inputs: { sheet: 1 }, outputs: { blank: 4 } }] }, store: {} },
        },
      },
      { type: 'addNode', node: { id: 'shelf', type: 'store', stocks: { sheet: 10 } } },
      { type: 'addNode', node: { id: 'laser', type: 'cutter', params: { rate: 0.5 } } },
      { type: 'addLink', link: { kind: 'flow', from: 'shelf', to: 'laser', quantity: 'sheet', capacity: 1 } },
    ];
    let w = inputs.reduce(applyInput, createWorld({ seed: 1, nodes: [], links: [] }));
    expect(validate(w, {})).toEqual([]);
    w = advance(w, 30, {}).world;
    expect(getNode(w, 'laser').stocks.blank).toBe(40); // all 10 sheets cut, 4 blanks each
  });

  it('an edit that names an undeclared quantity is refused once the world declares its quantities', () => {
    const w = applyInput(createWorld({ seed: 1, nodes: [], links: [] }), { type: 'define', defs: { quantities: { sheet: {} }, types: { store: {} } } });
    expect(() => applyInput(w, { type: 'addNode', node: { id: 'x', type: 'store', stocks: { sheeet: 1 } } })).toThrow(/unknown quantity "sheeet"/);
  });
});
