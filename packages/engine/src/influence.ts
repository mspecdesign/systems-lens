import { availability, indexLinks, type LinkIndex } from './graph';
import { AVAILABILITY, CAPACITY, type InfluenceLink, type Node, type Read, type Shape, type World } from './types';

export function evaluateShape(shape: Shape, x: number): number {
  switch (shape.type) {
    case 'linear':
      return shape.gain * x + (shape.offset ?? 0);
    case 'threshold':
      return x >= shape.at ? shape.above : shape.below;
    case 'curve': {
      const pts = shape.points;
      if (pts.length === 0) return 0;
      if (x <= pts[0]![0]) return pts[0]![1];
      for (let i = 1; i < pts.length; i++) {
        const [x1, y1] = pts[i]!;
        if (x <= x1) {
          const [x0, y0] = pts[i - 1]!;
          return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
        }
      }
      return pts[pts.length - 1]![1];
    }
  }
}

/** +1 if more input never means less output, -1 if it never means more, 0 if flat or mixed. */
export function shapePolarity(shape: Shape): -1 | 0 | 1 {
  switch (shape.type) {
    case 'linear':
      return Math.sign(shape.gain) as -1 | 0 | 1;
    case 'threshold':
      return Math.sign(shape.above - shape.below) as -1 | 0 | 1;
    case 'curve': {
      let rises = false;
      let falls = false;
      for (let i = 1; i < shape.points.length; i++) {
        const dy = shape.points[i]![1] - shape.points[i - 1]![1];
        if (dy > 0) rises = true;
        if (dy < 0) falls = true;
      }
      return rises === falls ? 0 : rises ? 1 : -1;
    }
  }
}

export function readValue(node: Node, read: Read, index: LinkIndex): number {
  if ('stock' in read) return node.stocks[read.stock] ?? 0;
  if ('param' in read) return read.param === AVAILABILITY ? availability(node) : (node.effective[read.param] ?? 0);
  if ('inflow' in read) return index.inflow.get(node.id)?.[read.inflow] ?? 0;
  if ('outflow' in read) return index.outflow.get(node.id)?.[read.outflow] ?? 0;
  return node.activity[read.activity] ?? 0;
}

function baseParam(node: Node, key: string): number {
  return node.params[key] ?? (key === AVAILABILITY ? 1 : 0);
}

/**
 * Recompute every node's effective parameters and every flow's effective capacity. All reads happen before any write, so every
 * influence sees last tick's values and a feedback loop is never a circular evaluation.
 * With `dt` omitted, perception delays are skipped (used to initialise a new world).
 */
export function applyInfluences(world: World, dt?: number): void {
  const index = indexLinks(world);
  const outputs: [InfluenceLink, number][] = [];

  for (const link of index.influences) {
    const input = readValue(index.byId.get(link.from)!, link.read, index);
    link.perceived =
      dt === undefined || link.delay <= 0
        ? input
        : link.perceived + (input - link.perceived) * Math.min(1, dt / link.delay);
    outputs.push([link, evaluateShape(link.shape, link.perceived)]);
  }

  // Per target (node or flow link), per parameter: the product of multiplies and the sum of adds.
  const terms = new Map<string, Map<string, { m: number; a: number }>>();
  for (const [link, value] of outputs) {
    if (!terms.has(link.to)) terms.set(link.to, new Map());
    const byParam = terms.get(link.to)!;
    const term = byParam.get(link.write) ?? { m: 1, a: 0 };
    if (link.mode === 'multiply') term.m *= value;
    else term.a += value;
    byParam.set(link.write, term);
  }

  for (const node of world.nodes) {
    const effective = { ...node.params };
    for (const [key, { m, a }] of terms.get(node.id) ?? []) effective[key] = (baseParam(node, key) + a) * m;
    node.effective = effective;
  }
  for (const link of world.links) {
    if (link.kind !== 'flow') continue;
    const term = terms.get(link.id)?.get(CAPACITY);
    link.effectiveCapacity = term ? Math.max(0, (link.capacity + term.a) * term.m) : link.capacity;
  }
}
