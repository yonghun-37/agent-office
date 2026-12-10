import { equipmentLoadPort, fabPropCatalog, isHbmEquipment, isReltestEquipment } from './equipment.js';
import type { ProcessEquipmentType } from './equipment.js';
import { itemBounds, transform, zoneOf } from './geometry.js';
import { buildOhtNetwork, type OhtPort, type OhtNetwork } from './rail-network.js';
import { wallPieces } from './access.js';
import {
  legacyPortTour,
  outsideRailCoverage,
  lowerCost,
  preservesService,
  ohtMetrics,
  processTransfers,
  scheduleProcessTours,
  unreachableOhtPorts,
  type OhtPreview,
} from './oht-optimize.js';
export type { OhtMetrics, OhtPreview } from './oht-optimize.js';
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
export function dockApproach(
  item: Item,
  position: OhtPort['position'],
  dx: number,
  dz: number,
): OhtPort['position'] {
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
function fabTransfers(office: Office) {
  const ports = Object.entries(office.world.items)
    .filter(([id, item]) => zoneOf(office, item.room) === 'cleanroom' && equipmentDock(id, item))
    .map(([id]) => id);
  return processTransfers(ports, office.world.items);
}

function routing(office: Office, demand?: [string, string][]) {
  const { rooms, walls, bays } = office.world;
  // Assign descendants to their nearest fab, including nested cleanroom rooms.
  const fab = (id: string) => {
    const seen = new Set<string>();
    while (rooms[id] && rooms[id].kind !== 'cleanroom') {
      if (seen.has(id)) return;
      seen.add(id);
      const parent = rooms[id].parent;
      if (!parent) return;
      id = parent;
    }
    return id;
  };
  const result: OhtNetwork = { nodes: [], edges: [], links: [], polylines: [] };
  const unreachable: string[] = [];
  const networks: OhtNetwork[] = [];
  for (const [roomId, r] of Object.entries(rooms)) {
    if (r.kind !== 'cleanroom') continue;
    const areas = r.ohtRouting
      ? [r.bounds]
      : Object.values(bays)
          .filter((b) => fab(b.room) === roomId && b.ohtRouting)
          .map((b) => b.bounds);
    const items = Object.entries(office.world.items).filter(([, item]) =>
      areas.length ? fab(item.room) === roomId : item.room === roomId || rooms[item.room]?.parent === roomId,
    );
    const ports = items.flatMap(([id, item]) => equipmentDock(id, item) ?? []);
    const obstacles = items
      .filter(([, item]) => item.footprint)
      .map(([id, item]) => ({ id, bounds: itemBounds(item) }));
    for (const wall of areas.length ? Object.values(walls) : []) {
      if (fab(wall.room) === roomId) {
        for (const bounds of wallPieces(wall)) obstacles.push({ id: '', bounds });
      }
    }
    const portIds = ports.map((p) => p.id);
    const scope = new Set(portIds.filter((id) => {
      const bay = office.world.items[id].bay;
      return r.ohtRouting || (bay && bays[bay]?.ohtRouting);
    }));
    if (areas.length) demand ??= fabTransfers(office);
    const roomDemand = demand?.filter(([a, b]) => portIds.includes(a) && portIds.includes(b)) ?? [];
    const transfers = roomDemand.filter(([a, b]) => scope.has(a) && scope.has(b));
    const network = buildOhtNetwork(ports, r.bounds, obstacles, areas, transfers, roomDemand);
    if (areas.length) scheduleProcessTours(network, office.world.items, scope, transfers);
    unreachable.push(...unreachableOhtPorts(network, portIds));
    networks.push(network);
  }
  const optimized = networks.some((n) => n.tours);
  for (const network of networks) {
    const base = result.nodes.length;
    const offset = ([a, b]: [number, number]): [number, number] => [a + base, b + base];
    result.nodes.push(...network.nodes);
    result.links.push(...network.links);
    result.polylines.push(...network.polylines);
    result.edges.push(...network.edges.map(offset));
    // Independent fab floors need separate vehicles even when every floor uses automatic rails.
    if (optimized || networks.length > 1) {
      const tours = network.tours ?? [legacyPortTour(network)];
      (result.tours ??= []).push(...tours.filter((t) => t.length));
    }
    if (optimized) {
      const arcs =
        network.directedEdges ??
        network.edges.flatMap(([a, b]): [number, number][] => [
          [a, b],
          [b, a],
        ]);
      (result.directedEdges ??= []).push(...arcs.map(offset));
    }
  }
  return { network: result, unreachable: unreachable.sort() };
}

export function deriveOht(office: Office): OhtNetwork {
  return routing(office).network;
}

export function disconnectedDocks(office: Office) {
  return routing(office).unreachable;
}

export function verifyOht(office: Office) {
  const unreachable = disconnectedDocks(office);
  if (unreachable.length) throw Error('Invalid office.json: disconnected OHT: ' + unreachable.join(', '));
}

export function previewOhtOptimization(source: Office, bay?: string): OhtPreview {
  const office = structuredClone(source);
  if (bay !== undefined) {
    const target = office.world.bays[bay];
    if (!target || zoneOf(office, target.room) !== 'cleanroom') throw Error('OHT 구역을 찾을 수 없습니다.');
    target.ohtRouting = 'process';
  } else {
    for (const r of Object.values(office.world.rooms)) if (r.kind === 'cleanroom') r.ohtRouting = 'process';
  }
  const demand = fabTransfers(source);
  const state = (layout: Office) => {
    const { network, unreachable } = routing(layout, demand);
    return { network, metrics: ohtMetrics(network, unreachable, demand) };
  };
  const alreadyOptimized =
    Object.values(source.world.rooms).some((r) => r.ohtRouting) ||
    Object.values(source.world.bays).some((b) => b.ohtRouting);
  const automatic = alreadyOptimized ? structuredClone(source) : source;
  if (alreadyOptimized) {
    for (const r of Object.values(automatic.world.rooms)) delete r.ohtRouting;
    for (const b of Object.values(automatic.world.bays)) delete b.ohtRouting;
  }
  const before = state(automatic),
    after = state(office);
  const sameMode =
    bay !== undefined
      ? source.world.bays[bay]?.ohtRouting
      : Object.values(source.world.rooms).every((r) => r.kind !== 'cleanroom' || r.ohtRouting);
  const current = !alreadyOptimized ? before : sameMode ? after : state(source);
  const hasTransfer = after.network.tours?.some((tour) => {
    const eligible = bay === undefined ? tour : tour.filter((id) => office.world.items[id].bay === bay);
    return new Set(eligible).size >= 2;
  });
  let reason: string | undefined;
  if (after.metrics.unreachablePorts.length) reason = '도달할 수 없는 포트의 위치와 장애물을 확인하세요.';
  else if (!hasTransfer) reason = '선택한 범위의 같은 팹에 연결할 OHT 포트가 두 개 이상 필요합니다.';
  else if (
    bay !== undefined &&
    outsideRailCoverage(current.network, source.world.bays[bay].bounds) !==
      outsideRailCoverage(after.network, source.world.bays[bay].bounds)
  )
    reason = '선택한 구역 밖의 선로가 이동합니다. 공용 선로를 변경하려면 팹 전체를 선택하세요.';
  else if (!Number.isFinite(after.metrics.totalTransfer))
    reason = '연결할 수 없는 공정 이송 경로가 있습니다.';
  else if ([before, current].some(({ metrics }) =>
    !preservesService(after.metrics, metrics) || !lowerCost(after.metrics, metrics)
  )) {
    return { office: source, before, after: current, applicable: false, reason: '현재 배치가 이미 최적입니다' };
  }
  return { office: reason ? source : office, before, after, applicable: !reason, reason };
}
