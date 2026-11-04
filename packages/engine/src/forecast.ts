import { resolve } from './defs';
import { EPSILON, indexLinks } from './graph';
import { evaluateShape, readValue } from './influence';
import type { Model, World } from './types';

/** A stock heading for empty or for its limit at last tick's net rate. */
export interface StockForecast {
  kind: 'stock';
  nodeId: string;
  quantity: string;
  level: number;
  /** Net units per second last tick. */
  rate: number;
  towards: 'empty' | 'full';
  /** Seconds until it gets there. */
  eta: number;
}

/** A threshold influence and how close it is to switching. */
export interface ThresholdForecast {
  kind: 'threshold';
  linkId: string;
  /** The node (or flow link) whose parameter will change. */
  target: string;
  param: string;
  value: number;
  at: number;
  /** Output now, and output once it switches. */
  now: number;
  after: number;
  /** Rate of change of what's read, when it can be known (stock reads). */
  rate?: number;
  /** Seconds until it switches, when the rate is known and heading towards `at`. */
  eta?: number;
}

export type Foresight = StockForecast | ThresholdForecast;

/**
 * Net rate of change of every stock last tick, by node and quantity: arrivals, minus sends,
 * plus process outputs, minus process inputs, plus per-unit charges on sends.
 * Changes made by `model.update` callbacks or by inputs aren't seen.
 */
export function netRates(world: World, model: Model): Map<string, Record<string, number>> {
  model = resolve(world, model); // the world's own definitions count too
  const rates = new Map<string, Record<string, number>>(world.nodes.map((n) => [n.id, {}]));
  const add = (nodeId: string, q: string, v: number) => {
    const r = rates.get(nodeId);
    if (r && v !== 0) r[q] = (r[q] ?? 0) + v;
  };

  for (const node of world.nodes) {
    for (const p of model.types?.[node.type]?.processes ?? []) {
      const cycles = node.activity[p.id] ?? 0;
      if (cycles === 0) continue;
      for (const [q, amount] of Object.entries(p.inputs ?? {})) add(node.id, q, -amount * cycles);
      for (const [q, amount] of Object.entries(p.outputs ?? {})) add(node.id, q, amount * cycles);
    }
  }
  for (const link of world.links) {
    if (link.kind !== 'flow') continue;
    add(link.to, link.quantity, link.delivered);
    add(link.from, link.quantity, -link.rate);
    for (const [q, perUnit] of Object.entries(link.perUnit)) add(link.from, q, perUnit * link.rate);
  }
  return rates;
}

/**
 * Look ahead from the current state at current rates: which stocks will empty or fill, and which
 * thresholds will switch, and when. Items with an ETA come first, soonest first.
 * A straight-line projection: it says where things are heading, not what the tick will do.
 */
export function forecast(world: World, model: Model): Foresight[] {
  model = resolve(world, model); // the world's own definitions count too
  const rates = netRates(world, model);
  const index = indexLinks(world);
  const items: Foresight[] = [];

  for (const node of world.nodes) {
    if (node.fogged) continue;
    for (const [quantity, rate] of Object.entries(rates.get(node.id) ?? {})) {
      if (model.quantities?.[quantity]?.perishable) continue; // unused time isn't filling up
      const level = node.stocks[quantity] ?? 0;
      const limit = node.limits[quantity];
      if (rate < -EPSILON && level > EPSILON) {
        items.push({ kind: 'stock', nodeId: node.id, quantity, level, rate, towards: 'empty', eta: level / -rate });
      } else if (rate > EPSILON && limit !== undefined && level < limit) {
        items.push({ kind: 'stock', nodeId: node.id, quantity, level, rate, towards: 'full', eta: (limit - level) / rate });
      }
    }
  }

  for (const link of index.influences) {
    if (link.shape.type !== 'threshold' || link.shape.above === link.shape.below) continue;
    const source = index.byId.get(link.from)!;
    const value = readValue(source, link.read, index);
    const above = value >= link.shape.at;
    const item: ThresholdForecast = {
      kind: 'threshold',
      linkId: link.id,
      target: link.to,
      param: link.write,
      value,
      at: link.shape.at,
      now: evaluateShape(link.shape, value),
      after: above ? link.shape.below : link.shape.above,
    };
    if ('stock' in link.read) {
      const rate = rates.get(source.id)?.[link.read.stock] ?? 0;
      item.rate = rate;
      if (!above && rate > EPSILON) item.eta = (link.shape.at - value) / rate;
      if (above && rate < -EPSILON) item.eta = (value - link.shape.at) / -rate;
    }
    items.push(item);
  }

  return items.sort((a, b) => (a.eta ?? Infinity) - (b.eta ?? Infinity));
}
