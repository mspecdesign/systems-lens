import { AVAILABILITY, type FlowLink, type InfluenceLink, type Node, type World } from './types';

export const EPSILON = 1e-9;

export interface LinkIndex {
  byId: Map<string, Node>;
  flowsById: Map<string, FlowLink>;
  /** Flow links that can carry: positive capacity and both ends revealed. */
  carrying: FlowLink[];
  /** Influence links with both ends revealed. */
  influences: InfluenceLink[];
  /** Units per second arriving at / sent from each node last tick, by quantity. */
  inflow: Map<string, Record<string, number>>;
  outflow: Map<string, Record<string, number>>;
  /** Quantities each node is fed by a carrying flow. A node is absent if nothing feeds it. */
  fedWith: Map<string, Set<string>>;
  /** Nodes with at least one carrying flow out. */
  feeding: Set<string>;
}

export function indexLinks(world: World): LinkIndex {
  const byId = new Map(world.nodes.map((n) => [n.id, n]));
  const flowsById = new Map<string, FlowLink>();
  for (const link of world.links) if (link.kind === 'flow') flowsById.set(link.id, link);
  const carrying: FlowLink[] = [];
  const influences: InfluenceLink[] = [];
  const inflow = new Map<string, Record<string, number>>();
  const outflow = new Map<string, Record<string, number>>();
  const fedWith = new Map<string, Set<string>>();
  const feeding = new Set<string>();

  for (const node of world.nodes) {
    inflow.set(node.id, {});
    outflow.set(node.id, {});
  }
  const hidden = (id: string) => byId.get(id)?.fogged ?? true;
  for (const link of world.links) {
    if (link.kind === 'influence') {
      const target = byId.get(link.to) ?? flowsById.get(link.to);
      if (!byId.has(link.from) || !target) throw new Error(`Influence ${link.id} references a missing node or link`);
      const targetHidden = 'kind' in target ? hidden(target.from) || hidden(target.to) : target.fogged;
      if (!hidden(link.from) && !targetHidden) influences.push(link);
      continue;
    }
    const from = byId.get(link.from);
    const to = byId.get(link.to);
    if (!from || !to) throw new Error(`Link ${link.id} references a missing node`);
    if (from.fogged || to.fogged || link.capacity <= 0) continue;
    carrying.push(link);
    feeding.add(from.id);
    if (!fedWith.has(to.id)) fedWith.set(to.id, new Set());
    fedWith.get(to.id)!.add(link.quantity);
    add(inflow.get(to.id)!, link.quantity, link.delivered);
    add(outflow.get(from.id)!, link.quantity, link.rate);
  }
  return { byId, flowsById, carrying, influences, inflow, outflow, fedWith, feeding };
}

export function availability(node: Node): number {
  return node.effective[AVAILABILITY] ?? 1;
}

export function sum(values: Record<string, number>): number {
  let total = 0;
  for (const v of Object.values(values)) total += v;
  return total;
}

function add(record: Record<string, number>, key: string, value: number): void {
  record[key] = (record[key] ?? 0) + value;
}
