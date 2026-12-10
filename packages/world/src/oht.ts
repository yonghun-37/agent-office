import { equipmentLoadPort, fabPropCatalog, isHbmEquipment, isReltestEquipment } from './equipment.js';
import type { ProcessEquipmentType } from './equipment.js';
import { itemBounds, transform, zoneOf } from './geometry.js';
import { buildOhtNetwork, type OhtPort, type OhtNetwork } from './rail-network.js';
import type { Item, Office } from './types.js';

function loadPort(type: string) {
  return (
    (Object.hasOwn(fabPropCatalog, type) || isHbmEquipment(type) || isReltestEquipment(type)) &&
    type !== 'stocker' &&
    equipmentLoadPort(type as ProcessEquipmentType)
  );
}
export function hasDock(type: string) {
  return type === 'stocker' || Boolean(loadPort(type));
}
export function equipmentDock(id: string, item: Item): OhtPort | undefined {
  if (!item.oht || item.tags.some((t) => t === 'analysis' || t === 'metrology')) return;
  if (item.type === 'stocker') {
    const slots = item.slots?.map((slot) => slot.offset[0]);
    const left = (slots?.length ? Math.min(...slots) : 0) - 1.2;
    return {
      id,
      position: transform([left, 1.68, 0], item.pose, item.scale),
      approach: transform([left - 0.9, 1.68, 0], item.pose, item.scale),
    };
  }
  const port = loadPort(item.type);
  if (!port) return;
  const position = transform(port.anchor, item.pose, item.scale);
  const angle = (item.pose[3] * Math.PI) / 180,
    front = port.side === 'front';
  const dx = front ? Math.sin(angle) : -Math.cos(angle),
    dz = front ? Math.cos(angle) : Math.sin(angle);
  return { id, position, approach: dockApproach(item, position, dx, dz) };
}
export function dockApproach(item: Item, position: OhtPort['position'], dx: number, dz: number): OhtPort['position'] {
  const [w, n, e, s] = itemBounds(item),
    [x, y, z] = position;
  const distance = Math.max(
    0,
    Math.min(
      dx > 0 ? (e + 0.95 - x) / dx : dx < 0 ? (w - 0.95 - x) / dx : Infinity,
      dz > 0 ? (s + 0.95 - z) / dz : dz < 0 ? (n - 0.95 - z) / dz : Infinity,
    ),
  );
  return [x + dx * distance, y, z + dz * distance];
}
export function deriveOht(office: Office): OhtNetwork {
  const result: OhtNetwork = { nodes: [], edges: [], links: [], polylines: [] };
  for (const [roomId, r] of Object.entries(office.world.rooms)) {
    if (r.kind !== 'cleanroom') continue;
    const items = Object.entries(office.world.items).filter(
      ([, item]) =>
        item.room === roomId ||
        (office.world.rooms[item.room].parent === roomId && zoneOf(office, item.room) === 'cleanroom'),
    );
    const ports = items.flatMap(([id, item]) => equipmentDock(id, item) ?? []);
    const obstacles = items.filter(([, i]) => i.footprint).map(([id, i]) => ({ id, bounds: itemBounds(i) }));
    const network = buildOhtNetwork(ports, r.bounds, obstacles),
      base = result.nodes.length;
    result.nodes.push(...network.nodes);
    result.links.push(...network.links);
    result.polylines.push(...network.polylines);
    result.edges.push(...network.edges.map(([a, b]): [number, number] => [a + base, b + base]));
  }
  return result;
}
