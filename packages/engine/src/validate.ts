import { resolve } from './defs';
import { CAPACITY, type Model, type World } from './types';

/**
 * Check a world against a model. Returns one message per problem; empty means valid.
 * Quantities and node types are only checked when the model declares them.
 * Not run inside the tick: call it when a world is built, loaded or edited.
 */
export function validate(world: World, model: Model): string[] {
  model = resolve(world, model); // the world's own definitions count too
  const problems: string[] = [];
  const quantity = (name: string, where: string) => {
    if (model.quantities && !(name in model.quantities)) problems.push(`${where}: unknown quantity "${name}"`);
  };

  for (const [typeName, type] of Object.entries(model.types ?? {})) {
    for (const p of type.processes ?? []) {
      for (const q of Object.keys(p.inputs ?? {})) quantity(q, `type ${typeName}, process ${p.id} input`);
      for (const q of Object.keys(p.outputs ?? {})) quantity(q, `type ${typeName}, process ${p.id} output`);
    }
  }

  const seen = new Set<string>();
  for (const id of [...world.nodes.map((n) => n.id), ...world.links.map((l) => l.id)]) {
    if (seen.has(id)) problems.push(`duplicate id "${id}"`);
    seen.add(id);
  }

  const nodes = new Map(world.nodes.map((n) => [n.id, n]));
  const flows = new Map(world.links.flatMap((l) => (l.kind === 'flow' ? [[l.id, l] as const] : [])));

  for (const [kind, effect] of Object.entries(model.tasks ?? {})) {
    for (const q of Object.keys(effect.consume ?? {})) quantity(q, `task ${kind} consumes`);
    for (const q of Object.keys(effect.produce ?? {})) quantity(q, `task ${kind} produces`);
  }

  for (const node of world.nodes) {
    if (model.types && !(node.type in model.types)) problems.push(`node ${node.id}: unknown type "${node.type}"`);
    if (node.task?.attend !== undefined && !world.nodes.some((n) => n.id === node.task?.attend)) {
      problems.push(`node ${node.id}: job attended by missing node "${node.task.attend}"`);
    }
    for (const q of Object.keys(node.stocks)) quantity(q, `node ${node.id} stock`);
    for (const q of Object.keys(node.limits)) quantity(q, `node ${node.id} limit`);
  }

  for (const link of world.links) {
    const where = `link ${link.id}`;
    if (!nodes.has(link.from)) problems.push(`${where}: missing node "${link.from}"`);
    if (link.kind === 'flow') {
      if (!nodes.has(link.to)) problems.push(`${where}: missing node "${link.to}"`);
      quantity(link.quantity, where);
      for (const q of Object.keys(link.perUnit)) quantity(q, `${where} perUnit`);
      continue;
    }
    if (!nodes.has(link.to) && !flows.has(link.to)) problems.push(`${where}: missing target "${link.to}"`);
    if (flows.has(link.to) && link.write !== CAPACITY) {
      problems.push(`${where}: an influence on a flow can only write "${CAPACITY}", not "${link.write}"`);
    }
    const read = link.read;
    if ('stock' in read) quantity(read.stock, `${where} read`);
    if ('inflow' in read) quantity(read.inflow, `${where} read`);
    if ('outflow' in read) quantity(read.outflow, `${where} read`);
  }

  const groupingIds = new Set<string>();
  for (const grouping of world.groupings) {
    const where = `grouping ${grouping.id}`;
    if (groupingIds.has(grouping.id)) problems.push(`${where}: duplicate grouping id`);
    groupingIds.add(grouping.id);

    const groups = new Map<string, string | undefined>();
    for (const group of grouping.groups) {
      if (groups.has(group.id)) problems.push(`${where}: duplicate group "${group.id}"`);
      // Group and node ids share a namespace in a view, where either can stand at the end of a line.
      if (nodes.has(group.id)) problems.push(`${where}: group "${group.id}" has the same id as a node`);
      groups.set(group.id, group.parent);
    }
    for (const [id, parent] of groups) {
      if (parent !== undefined && !groups.has(parent)) problems.push(`${where}: group "${id}" has missing parent "${parent}"`);
      const seen = new Set([id]);
      for (let at = parent; at !== undefined; at = groups.get(at)) {
        if (seen.has(at)) {
          problems.push(`${where}: group "${id}" is inside itself`);
          break;
        }
        seen.add(at);
      }
    }
    for (const [nodeId, groupId] of Object.entries(grouping.members)) {
      if (!nodes.has(nodeId)) problems.push(`${where}: member "${nodeId}" is not a node`);
      if (!groups.has(groupId)) problems.push(`${where}: node "${nodeId}" is in missing group "${groupId}"`);
    }
    for (const q of Object.keys(grouping.combine ?? {})) quantity(q, `${where} combine`);
  }

  return problems;
}
